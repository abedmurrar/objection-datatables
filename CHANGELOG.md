# Changelog

## 3.1.0 (Unreleased)

- Paths of relations in the `relations` option, like `'director.agency': ['name']`: a request for `director.agency.name` loads the director with only the keys, and its agency with its name.
- The columns of relations are searched, through `EXISTS`, so a row with many matching related rows comes once and the counts stay right. This covers the global search, the search of each column, and the fixed and multi-column searches.
- A column of a relation of one row, like `director.name` or `director.agency.name`, orders the rows, through a subquery.
- A query's `allowGraph()` narrows the `relations` option: a request for a relation outside it is left out instead of throwing.

## 3.0.0 (2026-12-22)

For [@abedmurrar/objection](https://github.com/abedmurrar/objection.js) 5.2.1 or later, installed as `objection`, and Node.js 22 or later. Tested on MySQL, MariaDB, PostgreSQL and SQLite, with the requests of DataTables 3.1.

### Breaking changes

- `dataTable(options)(Model)` in place of `dataTable(Model)`. The `columns` option lists the columns a request may select, search and order by; version 2 took any column of the `jsonSchema`, also columns like a password hash. The `relations` option lists the relations a request may load, with their columns, and `maxLength` caps the page (100 rows by default, also for `length: -1`).
- The query resolves to the reply of the DataTables protocol, `{ draw, recordsTotal, recordsFiltered, data }`, in place of the `{ results, total }` of `range()`.
- A request that matches no rows gives an empty page instead of throwing a `NotFoundError`.

### Fixes

- The search is grouped in parentheses, so a row that a `where()` of the query leaves out can't come back through the search.
- The order of a request names a column by its index among all the columns, relations included, as DataTables sends it. Version 2 ordered by the wrong column when a relation came before it.
- The search works on PostgreSQL, also for number columns, and ignores case there too. `%` and `_` in a search are text, not wildcards.
- `draw` is an integer in the reply, as the protocol asks against XSS.
- `recordsTotal` counts the rows without the search, and `recordsFiltered` with it. Version 2 sent one count for both.
- The rows come in the same order on each page: the id follows the requested order.

### New

- The smart search of DataTables: every word must be in a column, and a quoted phrase is one word. The search of each column, and the fixed and multi-column searches of DataTables 3.
- Relation columns like `director.name` and `actors[, ].name` load the relation with only those columns.
- The parameters are read nested (`qs`, JSON), with flat keys like `columns[0][data]` (the default query parser of Express 5), or as `URLSearchParams`. Keys like `__proto__` are ignored, and a request is capped in columns, orders and search words.
- A page that isn't full needs no count query.
- TypeScript typings for the fork, with the typed reply, also for a custom query builder.
- Tests on MySQL, MariaDB, PostgreSQL and SQLite in GitHub Actions, and releases through npm trusted publishing with provenance.

## 2.1.0 (2021-08-24)

- Updated packages and fixed the typings.

## 2.0.0 (2021-08-24)

- TypeScript typings.

## 1.0.1 (2020-10-18)

- The parameters reach the query.
