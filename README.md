# objection-datatables

[![npm](https://img.shields.io/npm/v/objection-datatables.svg)](https://www.npmjs.com/package/objection-datatables)
[![test](https://github.com/abedmurrar/objection-datatables/actions/workflows/test.yml/badge.svg)](https://github.com/abedmurrar/objection-datatables/actions/workflows/test.yml)

Server-side processing for [DataTables](https://datatables.net/manual/server-side) with [@abedmurrar/objection](https://github.com/abedmurrar/objection.js), a maintained fork of objection.js. One call reads the request that DataTables sends, and the query selects, searches, orders and pages the rows, loads the requested relations, and resolves to the reply that DataTables reads.

```js
app.get('/movies', async (req, res) => {
  res.json(await Movie.query().dataTable(req.query));
});
```

It works with DataTables 3 (and 2), with or without jQuery, on MySQL, MariaDB, PostgreSQL and SQLite.

**This version is for `@abedmurrar/objection` 5.2.1 or later**, not for objection.js 3. Version 2 of this package is the one for objection.js 2.

## Installation

The package imports nothing from objection: it extends the model class you give it. Install `@abedmurrar/objection` under the name `objection`, as its plugins expect:

```sh
npm install objection@npm:@abedmurrar/objection knex objection-datatables
```

## Usage

List the columns that a request may read, and the relations with their columns:

```js
const { Model } = require('objection');
const dataTable = require('objection-datatables');

class Person extends Model {
  static tableName = 'people';
}

class Movie extends dataTable({
  columns: ['id', 'title', 'genre', 'year'],
  relations: { director: ['name'] },
})(Model) {
  static tableName = 'movies';

  static relationMappings = {
    director: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: { from: 'movies.directorId', to: 'people.id' },
    },
  };
}
```

In ES modules, `import dataTable from 'objection-datatables'` works too.

The route passes the parameters of the request: `req.query` for the GET request that DataTables sends by default, or `req.body` for a POST.

```js
app.get('/movies', async (req, res) => {
  const reply = await Movie.query()
    .where('year', '>=', 1990) // Your own filters stay: the search can't widen them.
    .dataTable(req.query);

  res.json(reply);
});
```

The page, with [DataTables 3](https://datatables.net/manual/server-side):

```js
import DataTable from 'datatables.net-dt';

new DataTable('#movies', {
  serverSide: true,
  ajax: '/movies',
  order: [[2, 'desc']],
  columns: [
    { data: 'title', title: 'Title' },
    { data: 'genre', title: 'Genre' },
    { data: 'year', title: 'Year' },
    { data: 'director.name', title: 'Director', orderable: false },
  ],
});
```

The reply:

```json
{
  "draw": 1,
  "recordsTotal": 120,
  "recordsFiltered": 120,
  "data": [
    {
      "title": "Heat",
      "genre": "crime",
      "year": 1995,
      "directorId": 2,
      "director": { "name": "Michael Mann" }
    }
  ]
}
```

## Options

| Option      | Default  | What it does                                                                                                                                                                                                                                    |
| ----------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `columns`   | required | The columns of the table that a request can select, search and order by. A request for any other column is left out, so a column like `passwordHash` can't be read or searched through the table.                                               |
| `relations` | `{}`     | The relations that a request can load, search and order by, each with the columns of the related table it can read: `{ director: ['name'], reviews: ['stars', 'text'] }`. A key can be a path of relations, like `'director.agency': ['name']`. |
| `maxLength` | `100`    | The most rows of one page, also for `length: -1` (all rows) and for a `length` above it. `Infinity` lets `-1` load every row.                                                                                                                   |

## What a request can do

- **Columns.** The query selects the requested columns of `columns`, plus the keys that load the requested relations.
- **Relations.** A column like `director.name`, or `actors[, ].name` for a list, loads the relation with only the requested columns of `relations`. A column that is only the relation, like `director`, loads all of the columns that `relations` lists for it. A path loads each relation on the way: `director.agency.name` loads the director with only the keys, and its agency with its name.
- **`allowGraph()`.** A query's own [`allowGraph()`](https://abedmurrar.github.io/objection.js/api/query-builder/eager-methods.html#allowgraph) narrows `relations` for one route: `Movie.query().allowGraph('director').dataTable(req.query)` leaves out a request for `reviews`, like a column outside `columns`, instead of throwing. Call it before `dataTable()`.
- **Paging.** `start` and `length`. `length` is capped at `maxLength`.
- **Ordering.** Any number of the orderable columns, then the id, so that rows with equal values keep their order from one page to the next. A column of a relation of one row, like `director.name` or `director.agency.name`, orders the rows too, through a subquery. A relation of many rows, like `actors[, ].name`, can't order them: a movie has many actors.
- **Search.** The search of DataTables: each word must be in one of the searchable columns, and a `"quoted phrase"` counts as one word. The columns of relations are searched too, through `EXISTS`, so a movie with two matching reviews comes once and the counts stay right. The search ignores case (on SQLite, for the letters A to Z only) and takes `%` and `_` as text. On PostgreSQL every column is searched as text, so numbers match too.
  - The search of a column, `columns[i][search][value]`, filters that column.
  - The fixed searches of DataTables 3 (`search.fixed()` and `column().search.fixed()`) and its multi-column searches filter the rows too. A fixed search with a function only runs in the browser, so the server leaves it out.
  - A regular expression is searched as text: DataTables leaves regular expressions to the server, and this one doesn't run them.
- **Counts.** `recordsFiltered` counts the rows of your query that match the search; `recordsTotal` counts the rows of your query without the search. A page that isn't full needs no count query, and a request without a search needs only one.
- **`draw`** comes back as an integer, as the [protocol](https://datatables.net/manual/server-side#Returned-data) asks, so that it can't carry a script.

A request can't make a huge query: it reads at most 100 columns, 10 columns to order by, 20 search terms of at most 10 words each, and 200 characters of each term.

### The parameters

`dataTable()` reads the parameters in each form a server gives them:

- nested, like `req.query` of Express 4 (the `qs` parser) and `req.body` of a JSON POST;
- with flat keys like `columns[0][data]`, like `req.query` of Express 5, whose default parser doesn't nest;
- a `URLSearchParams`.

Keys like `__proto__` are ignored.

## With your own filters, joins and query builder

`dataTable()` is a method of the query builder, so the rest of the query is yours: filters, `modifyGraph()`, a transaction (`Movie.query(trx)`), and the methods of your own query builder class. Give the plugin a model class whose `QueryBuilder` is already your class, and the methods stay.

```js
class MovieQueryBuilder extends Model.QueryBuilder {
  released() {
    return this.whereNotNull('year');
  }
}

class BaseMovie extends Model {
  static QueryBuilder = MovieQueryBuilder;
}

class Movie extends dataTable({ columns: ['id', 'title'] })(BaseMovie) {
  static tableName = 'movies';
}

await Movie.query().released().dataTable(req.query);
```

Don't call `select()`, `limit()`, `offset()` or `orderBy()` with `dataTable()`: it sets those from the request.

## TypeScript

The typings come with the package. The model class gets `dataTable()`, and its result is typed:

```ts
import { Model } from 'objection';
import dataTable from 'objection-datatables';

class Movie extends dataTable({ columns: ['id', 'title'] })(Model) {
  static tableName = 'movies';
  id!: number;
  title!: string;
}

const reply = await Movie.query().dataTable(req.query);
reply.data[0].title; // string
reply.recordsFiltered; // number
```

## Upgrading from version 2

- Install `@abedmurrar/objection` as `objection` (above). Node.js 22 or later.
- `dataTable` takes the options first: `dataTable({ columns: [...] })(Model)` in place of `dataTable(Model)`. The `columns` option lists what a request may read: version 2 read any column of the `jsonSchema`.
- The query resolves to the whole reply, `{ draw, recordsTotal, recordsFiltered, data }`, in place of `{ results, total }`. Send it as it is: no `dataSrc` is needed on the page.
- No rows is an empty page, not a `NotFoundError`.
- A relation needs the `relations` option, and loads only the columns listed there.
- The search is grouped in parentheses, so it no longer widens a `where()` of your query, and it's the smart search of DataTables, word by word.

## License

MIT
