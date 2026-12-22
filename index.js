'use strict';

// Server-side processing for DataTables (https://datatables.net/manual/server-side)
// on the query builder of @abedmurrar/objection.

const NAME = 'objection-datatables';

// Bounds on what one request can ask for, so that a request can't build a huge
// query: columns of the table, columns to order by, search terms, and words of
// one term.
const MAX_COLUMNS = 100;
const MAX_ORDER = 10;
const MAX_TERMS = 20;
const MAX_WORDS = 10;
const MAX_TERM_LENGTH = 200;

// DataTables sends this text in place of a search term that is a function,
// which only works in the browser.
const FUNCTION_TERM = 'function';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Returns a mixin that adds `dataTable(params)` to the query builder of a
 * model class.
 */
function dataTable(options) {
  const config = checkOptions(options);

  return (ModelClass) => {
    class DataTableQueryBuilder extends ModelClass.QueryBuilder {
      dataTable(params) {
        const allowed = this.allowedGraphExpression();
        const isAllowed = (path) => allowed === null || allowed.isSubExpression(path);
        const request = parseRequest(params, config, isAllowed);
        const relations = relationsToLoad(request, config, this.modelClass());

        this._dataTable = { request, relations };
        this._dataTableSearch = true;

        for (const [path, columns] of relations) {
          this.withGraphFetched(path).modifyGraph(path, (builder) => {
            const table = builder.tableRefFor(builder.modelClass());
            builder.select([...columns].map((column) => `${table}.${column}`));
          });
        }

        if (request.limit !== null) {
          this.limit(request.limit);
        }

        if (request.start > 0) {
          this.offset(request.start);
        }

        return this.onBuild(buildDataTableQuery).runAfter(dataTableResponse);
      }
    }

    return class extends ModelClass {
      static QueryBuilder = DataTableQueryBuilder;
    };
  };
}

function checkOptions(options) {
  if (options === null || typeof options !== 'object') {
    throw new TypeError(`${NAME}: pass the options, like dataTable({ columns: ['id', 'name'] })`);
  }

  const { columns, relations = {}, maxLength = 100 } = options;

  if (!isNameList(columns) || columns.length === 0) {
    throw new TypeError(`${NAME}: the columns option must be a list of column names`);
  }

  if (relations === null || typeof relations !== 'object' || Array.isArray(relations)) {
    throw new TypeError(`${NAME}: the relations option must map relation names to column names`);
  }

  for (const [path, relationColumns] of Object.entries(relations)) {
    if (!/^[^.[\]]+(\.[^.[\]]+)*$/.test(path)) {
      throw new TypeError(`${NAME}: ${path} isn't a relation or a path of relations like director.agency`);
    }

    if (!isNameList(relationColumns) || relationColumns.length === 0) {
      throw new TypeError(`${NAME}: the relation ${path} needs a list of column names`);
    }
  }

  if (!(maxLength === Number.POSITIVE_INFINITY || (Number.isInteger(maxLength) && maxLength > 0))) {
    throw new TypeError(`${NAME}: maxLength must be a positive integer or Infinity`);
  }

  return {
    columns: new Set(columns),
    relations: new Map(Object.entries(relations).map(([name, cols]) => [name, new Set(cols)])),
    maxLength,
  };
}

function isNameList(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item !== '');
}

// The request

function parseRequest(params, config, isAllowed) {
  const raw = unflatten(params);
  const columns = indexedList(raw.columns, MAX_COLUMNS).map((column) =>
    parseColumn(column, config, isAllowed),
  );
  const search = isObject(raw.search) ? raw.search : {};
  const filters = [];

  // The columns that a search can look in: those of the table and of relations.
  const hasColumn = (column) => column?.ref != null && column.ref.column !== null;
  const searchable = columns.flatMap((column, i) => (hasColumn(column) && column.searchable ? [i] : []));

  addFilter(filters, searchable, text(search.value));

  for (const fixed of list(search.fixed)) {
    addFilter(filters, searchable, fixedTerm(fixed));
  }

  for (const group of [...list(search.groups), ...list(search.groupsFixed)]) {
    if (isObject(group)) {
      const indexes = list(group.columns).map(integer);
      const groupColumns = indexes.filter((i) => hasColumn(columns[i]));
      const term = group.name === undefined ? text(group.term) : fixedTerm(group);
      addFilter(filters, groupColumns, term);
    }
  }

  columns.forEach((column, i) => {
    if (hasColumn(column)) {
      addFilter(filters, [i], column.search);

      for (const term of column.fixed) {
        addFilter(filters, [i], term);
      }
    }
  });

  const order = indexedList(raw.order, MAX_ORDER).flatMap((item) => {
    const column = isObject(item) ? columns[integer(item.column)] : undefined;

    if (!hasColumn(column) || !column.orderable) {
      return [];
    }

    return [{ ref: column.ref, dir: text(item.dir).toLowerCase() === 'desc' ? 'desc' : 'asc' }];
  });

  const start = Math.max(integer(raw.start) ?? 0, 0);
  let length = integer(raw.length) ?? 10;

  if (length < 1 || length > config.maxLength) {
    length = config.maxLength;
  }

  return {
    draw: Math.max(integer(raw.draw) ?? 0, 0),
    start,
    limit: length === Number.POSITIVE_INFINITY ? null : length,
    columns,
    order,
    filters: filters.slice(0, MAX_TERMS).map((filter) => ({
      refs: uniqueRefs(filter.columns.map((i) => columns[i].ref)),
      words: filter.words,
    })),
  };
}

// A column of the request refers to a column of the table, `{ path: '', column }`,
// to a column of a relation, `{ path: 'director.agency', column: 'name' }`, or
// to a whole relation, `{ path: 'director', column: null }`. Anything else, and
// anything outside the options or the query's allowGraph(), refers to nothing.
function parseColumn(column, config, isAllowed) {
  const data = isObject(column) ? text(column.data) : '';
  const search = isObject(column) && isObject(column.search) ? column.search : {};
  const parsed = {
    ref: null,
    searchable: isObject(column) ? flag(column.searchable) : false,
    orderable: isObject(column) ? flag(column.orderable) : false,
    search: text(search.value),
    fixed: list(search.fixed).map(fixedTerm),
  };

  if (config.columns.has(data)) {
    parsed.ref = { path: '', column: data };
    return parsed;
  }

  // The syntax of `columns.data`: `director.name`, `director.agency.name`, or
  // `actors[, ].name`, whose brackets join the names of a list for display.
  const segments = data.replace(/\[[^\]]*\]/g, '').split('.');

  if (segments.some((segment) => segment === '')) {
    return parsed;
  }

  const wholePath = segments.join('.');
  const path = segments.slice(0, -1).join('.');
  const name = segments[segments.length - 1];

  if (config.relations.has(wholePath) && isAllowed(wholePath)) {
    parsed.ref = { path: wholePath, column: null };
  } else if (config.relations.get(path)?.has(name) && isAllowed(path)) {
    parsed.ref = { path, column: name };
  }

  return parsed;
}

function uniqueRefs(refs) {
  const unique = new Map();

  for (const ref of refs) {
    unique.set(`${ref.path}\0${ref.column}`, ref);
  }

  return [...unique.values()];
}

// The relations to load, each path with its columns: the requested ones, and
// the keys that load the relations below it. A relation above a requested one,
// like `director` for `director.agency.name`, gets only those keys.
function relationsToLoad(request, config, modelClass) {
  const relations = new Map();
  const columnsOf = (path) => {
    if (!relations.has(path)) {
      relations.set(path, new Set());
    }

    return relations.get(path);
  };

  for (const { ref } of request.columns) {
    if (ref === null || ref.path === '') {
      continue;
    }

    const columns = columnsOf(ref.path);

    if (ref.column === null) {
      for (const column of config.relations.get(ref.path)) {
        columns.add(column);
      }
    } else {
      columns.add(ref.column);
    }
  }

  for (const path of [...relations.keys()]) {
    const segments = path.split('.');

    for (let i = 1; i < segments.length; i++) {
      const parent = segments.slice(0, i).join('.');
      const relation = relationAt(modelClass, segments.slice(0, i + 1));

      for (const column of relation.ownerProp.cols) {
        columnsOf(parent).add(column);
      }
    }
  }

  return relations;
}

// The relation at the end of a path of relation names.
function relationAt(modelClass, segments) {
  let relation = null;

  for (const name of segments) {
    relation = modelClass.getRelation(name);
    modelClass = relation.relatedModelClass;
  }

  return relation;
}

function addFilter(filters, columns, term) {
  const words = searchWords(term);

  if (words.length > 0) {
    filters.push({ columns, words });
  }
}

// The smart search of DataTables: every word must be in one of the columns, and
// a "quoted phrase" counts as one word.
function searchWords(term) {
  const words = [];

  for (const match of term.slice(0, MAX_TERM_LENGTH).matchAll(/"([^"]*)"|(\S+)/g)) {
    const word = (match[1] ?? match[2]).trim();

    if (word !== '') {
      words.push(word);
    }
  }

  return words.slice(0, MAX_WORDS);
}

function fixedTerm(fixed) {
  const term = isObject(fixed) ? text(fixed.term) : '';
  return term === FUNCTION_TERM ? '' : term;
}

// The query

function buildDataTableQuery(builder) {
  const { request, relations } = builder._dataTable;
  const modelClass = builder.modelClass();
  const table = builder.tableRefFor(modelClass);
  const ref = (column) => `${table}.${column}`;
  const select = new Set();

  for (const column of request.columns) {
    if (column.ref?.path === '') {
      select.add(column.ref.column);
    }
  }

  // The keys that load the relations.
  for (const path of relations.keys()) {
    if (!path.includes('.')) {
      for (const column of modelClass.getRelation(path).ownerProp.cols) {
        select.add(column);
      }
    }
  }

  if (select.size === 0) {
    for (const column of modelClass.getIdColumnArray()) {
      select.add(column);
    }
  }

  builder.select([...select].map(ref));

  if (builder._dataTableSearch) {
    const like = `${isPostgres(builder) ? 'cast(?? as text) ilike ?' : '?? like ?'} escape '!'`;

    for (const filter of request.filters) {
      for (const word of filter.words) {
        const pattern = `%${word.replace(/[!%_]/g, '!$&')}%`;

        if (filter.refs.length === 0) {
          builder.whereRaw('1 = 0');
          continue;
        }

        builder.where((group) => {
          for (const { path, column } of filter.refs) {
            if (path === '') {
              group.orWhereRaw(like, [ref(column), pattern]);
            } else {
              // A row matches when one of its related rows does: EXISTS, so
              // that many related rows don't repeat the row.
              const related = relatedSubquery(modelClass, path);
              group.orWhereExists(related.query.whereRaw(like, [`${related.table}.${column}`, pattern]));
            }
          }
        });
      }
    }
  }

  const ordered = new Set();

  for (const { ref: column, dir } of request.order) {
    const key = `${column.path}\0${column.column}`;

    if (ordered.has(key)) {
      continue;
    }

    if (column.path === '') {
      ordered.add(key);
      builder.orderBy(ref(column.column), dir);
    } else if (isToOne(modelClass, column.path)) {
      // The value of the one related row, like the name of the director.
      const related = relatedSubquery(modelClass, column.path);
      ordered.add(key);
      builder.orderByRaw(`(?) ${dir}`, [related.query.select(`${related.table}.${column.column}`)]);
    }
  }

  // The same order on every page, also for rows with equal values.
  for (const column of modelClass.getIdColumnArray()) {
    if (!ordered.has(`\0${column}`)) {
      builder.orderBy(ref(column), 'asc');
    }
  }
}

// A subquery of the rows at a path of relations that belong to the row of the
// outer query, and the name of the table of the last relation in it.
function relatedSubquery(modelClass, path) {
  const [first, ...rest] = path.split('.');
  const query = modelClass.relatedQuery(first);

  // As a subquery, relatedQuery() names its table after the relation, like
  // `people as director`, and joinRelated() names the table of `agency.city`
  // `agency:city`.
  if (rest.length === 0) {
    return { query, table: first };
  }

  query.joinRelated(rest.join('.'));
  return { query, table: rest.join(':') };
}

// Whether each relation of the path gives one row at most, so that its column
// can order the rows.
function isToOne(modelClass, path) {
  for (const name of path.split('.')) {
    const relation = modelClass.getRelation(name);

    if (!relation.isOneToOne()) {
      return false;
    }

    modelClass = relation.relatedModelClass;
  }

  return true;
}

function isPostgres(builder) {
  const dialect = builder.knex().client.dialect ?? '';
  return /^(postgres|cockroach|redshift)/.test(dialect);
}

// The response: https://datatables.net/manual/server-side#Returned-data
async function dataTableResponse(data, builder) {
  if (!Array.isArray(data)) {
    return data;
  }

  const { request } = builder._dataTable;
  const searching = request.filters.length > 0;
  let recordsFiltered;

  // A page that isn't full is the last one, which gives the count.
  if ((data.length > 0 || request.start === 0) && (request.limit === null || data.length < request.limit)) {
    recordsFiltered = request.start + data.length;
  } else {
    recordsFiltered = await builder.resultSize();
  }

  let recordsTotal = recordsFiltered;

  if (searching) {
    const unsearched = builder.clone();
    unsearched._dataTableSearch = false;
    recordsTotal = await unsearched.resultSize();
  }

  return { draw: request.draw, recordsTotal, recordsFiltered, data };
}

// Reading the parameters, which come from a query string or a JSON body

// Takes the parameters as an object, nested like `qs` and JSON give them, or
// flat with keys like `columns[0][data]`, like `URLSearchParams` and the
// default query parser of Express 5 give them.
function unflatten(params) {
  if (params instanceof URLSearchParams) {
    params = Object.fromEntries(params);
  }

  if (!isObject(params)) {
    return {};
  }

  const root = Object.create(null);

  for (const [key, value] of Object.entries(params)) {
    if (FORBIDDEN_KEYS.has(key)) {
      continue;
    }

    const match = /^([^[\]]+)((?:\[[^[\]]*\])*)$/.exec(key);

    if (match === null || match[2] === '') {
      root[key] = value;
      continue;
    }

    const path = [match[1], ...Array.from(match[2].matchAll(/\[([^[\]]*)\]/g), (m) => m[1])];

    if (path.length > 6 || path.some((part) => part === '' || FORBIDDEN_KEYS.has(part))) {
      continue;
    }

    let node = root;

    for (const part of path.slice(0, -1)) {
      if (node[part] === undefined) {
        node[part] = Object.create(null);
      }

      node = node[part];

      if (!isObject(node)) {
        break;
      }
    }

    if (isObject(node)) {
      node[path[path.length - 1]] = value;
    }
  }

  return root;
}

// A list by index, like `columns` and `order`. `qs` gives an object with the
// indexes as keys for a list longer than 20, and so does `unflatten()`.
function indexedList(value, max) {
  if (Array.isArray(value)) {
    return value.slice(0, max);
  }

  const items = [];

  if (isObject(value)) {
    for (const key of Object.keys(value)) {
      if (/^\d+$/.test(key) && Number(key) < max) {
        items[Number(key)] = value[key];
      }
    }
  }

  return Array.from(items);
}

function list(value) {
  return indexedList(value, MAX_TERMS);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value) {
  if (typeof value === 'string') {
    return value;
  }

  return typeof value === 'number' ? String(value) : '';
}

function integer(value) {
  const number = typeof value === 'number' ? value : Number.parseInt(text(value), 10);
  return Number.isSafeInteger(number) ? number : null;
}

// DataTables sends `true` and `false`: as text in a query string, as booleans
// in JSON.
function flag(value) {
  return value === undefined || value === true || value === 'true';
}

module.exports = dataTable;
module.exports.dataTable = dataTable;
module.exports.default = dataTable;
