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
        const request = parseRequest(params, config);
        const relations = requestedRelations(request, config);

        this._dataTable = { request, relations };
        this._dataTableSearch = true;

        for (const [name, columns] of relations) {
          this.withGraphFetched(name).modifyGraph(name, (builder) => {
            const table = builder.tableRefFor(builder.modelClass());
            builder.select(columns.map((column) => `${table}.${column}`));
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

  for (const [name, relationColumns] of Object.entries(relations)) {
    if (!isNameList(relationColumns) || relationColumns.length === 0) {
      throw new TypeError(`${NAME}: the relation ${name} needs a list of column names`);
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

function parseRequest(params, config) {
  const raw = unflatten(params);
  const columns = indexedList(raw.columns, MAX_COLUMNS).map((column) => parseColumn(column, config));
  const search = isObject(raw.search) ? raw.search : {};
  const filters = [];

  const searchable = columns.flatMap((column, i) => (column.table !== null && column.searchable ? [i] : []));

  addFilter(filters, searchable, text(search.value));

  for (const fixed of list(search.fixed)) {
    addFilter(filters, searchable, fixedTerm(fixed));
  }

  for (const group of [...list(search.groups), ...list(search.groupsFixed)]) {
    if (isObject(group)) {
      const indexes = list(group.columns).map(integer);
      const groupColumns = indexes.filter((i) => columns[i]?.table != null);
      const term = group.name === undefined ? text(group.term) : fixedTerm(group);
      addFilter(filters, groupColumns, term);
    }
  }

  columns.forEach((column, i) => {
    if (column.table !== null) {
      addFilter(filters, [i], column.search);

      for (const term of column.fixed) {
        addFilter(filters, [i], term);
      }
    }
  });

  const order = indexedList(raw.order, MAX_ORDER).flatMap((item) => {
    const column = isObject(item) ? columns[integer(item.column)] : undefined;

    if (column === undefined || column.table === null || !column.orderable) {
      return [];
    }

    return [{ column: column.table, dir: text(item.dir).toLowerCase() === 'desc' ? 'desc' : 'asc' }];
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
      columns: [...new Set(filter.columns.map((i) => columns[i].table))],
      words: filter.words,
    })),
  };
}

function parseColumn(column, config) {
  const data = isObject(column) ? text(column.data) : '';
  const search = isObject(column) && isObject(column.search) ? column.search : {};
  const parsed = {
    table: null,
    relation: null,
    relationColumn: null,
    searchable: isObject(column) ? flag(column.searchable) : false,
    orderable: isObject(column) ? flag(column.orderable) : false,
    search: text(search.value),
    fixed: list(search.fixed).map(fixedTerm),
  };

  if (config.columns.has(data)) {
    parsed.table = data;
    return parsed;
  }

  // A relation, like `owner`, or a column of one, like `owner.name` or
  // `actors[, ].name`, in the syntax of `columns.data`.
  const match = /^([^.[\]]+)(?:\[[^\]]*\])?(?:\.([^.[\]]+))?$/.exec(data);
  const relationColumns = match ? config.relations.get(match[1]) : undefined;

  if (relationColumns && (match[2] === undefined || relationColumns.has(match[2]))) {
    parsed.relation = match[1];
    parsed.relationColumn = match[2] ?? null;
  }

  return parsed;
}

function requestedRelations(request, config) {
  const relations = new Map();

  for (const column of request.columns) {
    if (column.relation !== null) {
      const columns = relations.get(column.relation) ?? new Set();

      if (column.relationColumn === null) {
        for (const name of config.relations.get(column.relation)) {
          columns.add(name);
        }
      } else {
        columns.add(column.relationColumn);
      }

      relations.set(column.relation, columns);
    }
  }

  return [...relations].map(([name, columns]) => [name, [...columns]]);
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
    if (column.table !== null) {
      select.add(column.table);
    }
  }

  // The keys that load the relations.
  for (const [name] of relations) {
    for (const column of modelClass.getRelation(name).ownerProp.cols) {
      select.add(column);
    }
  }

  if (select.size === 0) {
    for (const column of modelClass.getIdColumnArray()) {
      select.add(column);
    }
  }

  builder.select([...select].map(ref));

  if (builder._dataTableSearch) {
    const like = isPostgres(builder) ? 'cast(?? as text) ilike ?' : '?? like ?';

    for (const filter of request.filters) {
      for (const word of filter.words) {
        const pattern = `%${word.replace(/[!%_]/g, '!$&')}%`;

        if (filter.columns.length === 0) {
          builder.whereRaw('1 = 0');
        } else {
          builder.where((group) => {
            for (const column of filter.columns) {
              group.orWhereRaw(`${like} escape '!'`, [ref(column), pattern]);
            }
          });
        }
      }
    }
  }

  const ordered = new Set();

  for (const { column, dir } of request.order) {
    if (!ordered.has(column)) {
      ordered.add(column);
      builder.orderBy(ref(column), dir);
    }
  }

  // The same order on every page, also for rows with equal values.
  for (const column of modelClass.getIdColumnArray()) {
    if (!ordered.has(column)) {
      builder.orderBy(ref(column), 'asc');
    }
  }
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
