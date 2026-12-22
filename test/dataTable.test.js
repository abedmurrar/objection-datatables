'use strict';

const assert = require('node:assert/strict');
const { after, before, describe, it } = require('node:test');
const { Model } = require('objection');
const dataTable = require('..');
const { connect, databases } = require('./db');

// A request like the one DataTables sends, as the nested object that a JSON
// body or the `qs` parser gives.
function request({ columns, order = [], search = '', start = 0, length = 10, draw = 1, ...rest }) {
  return {
    draw,
    start,
    length,
    search: typeof search === 'string' ? { value: search, regex: false, fixed: [] } : search,
    order: order.map(([column, dir]) => ({ column, dir, name: '' })),
    columns: columns.map((column) => {
      const {
        data,
        searchable = true,
        orderable = true,
        search: value = '',
        fixed = [],
      } = typeof column === 'string' ? { data: column } : column;
      return { data, name: '', searchable, orderable, search: { value, regex: false, fixed } };
    }),
    ...rest,
  };
}

// The same request as the flat keys of a query string, like `URLSearchParams`
// and the default query parser of Express 5 give them.
function flat(value, prefix = '', out = {}) {
  for (const [key, item] of Object.entries(value)) {
    const name = prefix === '' ? key : `${prefix}[${key}]`;

    if (item !== null && typeof item === 'object') {
      flat(item, name, out);
    } else {
      out[name] = String(item);
    }
  }

  return out;
}

const titles = (response) => response.data.map((movie) => movie.title);

for (const database of databases()) {
  describe(`dataTable() on ${database}`, () => {
    let knex;
    let Movie;
    let Person;
    let queries;

    before(async () => {
      knex = await connect(database);

      for (const table of ['movies_actors', 'reviews', 'movies', 'people', 'agencies']) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('agencies', (table) => {
        table.increments('id');
        table.string('name');
        table.string('phone');
      });

      await knex.schema.createTable('people', (table) => {
        table.increments('id');
        table.string('name');
        table.string('email');
        table.integer('agencyId').unsigned().references('agencies.id');
      });

      await knex.schema.createTable('movies', (table) => {
        table.increments('id');
        table.string('title');
        table.string('genre');
        table.integer('year');
        table.integer('directorId').unsigned().references('people.id');
        table.string('budgetNotes');
      });

      await knex.schema.createTable('reviews', (table) => {
        table.increments('id');
        table.integer('movieId').unsigned().references('movies.id');
        table.integer('stars');
        table.string('text');
        table.string('reviewerEmail');
      });

      await knex.schema.createTable('movies_actors', (table) => {
        table.integer('movieId').unsigned().references('movies.id');
        table.integer('personId').unsigned().references('people.id');
      });

      await knex('agencies').insert([
        { name: 'Zenith Artists', phone: '555-0001' },
        { name: 'Apex Talent', phone: '555-0002' },
      ]);

      await knex('people').insert([
        { name: 'Kathryn Bigelow', email: 'kb@example.com', agencyId: 1 },
        { name: 'Michael Mann', email: 'mm@example.com', agencyId: 2 },
        { name: 'Sigourney Weaver', email: 'sw@example.com' },
        { name: 'Al Pacino', email: 'ap@example.com' },
        { name: 'Robert De Niro', email: 'rd@example.com' },
      ]);

      await knex('movies').insert([
        { title: 'Heat', genre: 'crime', year: 1995, directorId: 2, budgetNotes: 'secret 1' },
        { title: 'Thief', genre: 'crime', year: 1981, directorId: 2, budgetNotes: 'secret 2' },
        { title: 'Point Break', genre: 'action', year: 1991, directorId: 1, budgetNotes: 'secret 3' },
        { title: 'Strange Days', genre: 'sci-fi', year: 1995, directorId: 1, budgetNotes: 'secret 4' },
        { title: 'The Hurt Locker', genre: 'war', year: 2008, directorId: 1, budgetNotes: 'secret 5' },
        { title: 'Collateral', genre: 'crime', year: 2004, directorId: 2, budgetNotes: 'secret 6' },
        { title: '100% Pure', genre: 'drama', year: 2001, directorId: 1, budgetNotes: 'secret 7' },
        { title: 'Under_score', genre: 'drama', year: 2002, directorId: 1, budgetNotes: 'secret 8' },
        { title: 'ÉCLAIR', genre: 'drama', year: 2003, directorId: 2, budgetNotes: 'secret 9' },
      ]);

      await knex('reviews').insert([
        { movieId: 1, stars: 5, text: 'Great heist', reviewerEmail: 'a@example.com' },
        { movieId: 1, stars: 4, text: 'Long', reviewerEmail: 'b@example.com' },
        { movieId: 2, stars: 3, text: 'Moody', reviewerEmail: 'c@example.com' },
      ]);

      await knex('movies_actors').insert([
        { movieId: 1, personId: 4 },
        { movieId: 1, personId: 5 },
        { movieId: 4, personId: 3 },
      ]);

      class Agency extends Model {
        static tableName = 'agencies';
      }

      Person = class Person extends Model {
        static tableName = 'people';

        static relationMappings = {
          agency: {
            relation: Model.BelongsToOneRelation,
            modelClass: Agency,
            join: { from: 'people.agencyId', to: 'agencies.id' },
          },
        };
      };

      class Review extends Model {
        static tableName = 'reviews';
      }

      Movie = class Movie extends (
        dataTable({
          columns: ['id', 'title', 'genre', 'year'],
          relations: {
            director: ['name'],
            'director.agency': ['name'],
            reviews: ['stars', 'text'],
            actors: ['name'],
          },
          maxLength: 5,
        })(Model)
      ) {
        static tableName = 'movies';

        static relationMappings = {
          director: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'movies.directorId', to: 'people.id' },
          },
          reviews: {
            relation: Model.HasManyRelation,
            modelClass: Review,
            join: { from: 'movies.id', to: 'reviews.movieId' },
          },
          actors: {
            relation: Model.ManyToManyRelation,
            modelClass: Person,
            join: {
              from: 'movies.id',
              through: { from: 'movies_actors.movieId', to: 'movies_actors.personId' },
              to: 'people.id',
            },
          },
        };
      };

      Model.knex(knex);

      queries = [];
      knex.on('query', (query) => queries.push(query.sql));
    });

    after(async () => {
      await knex?.destroy();
    });

    describe('the response', () => {
      it('has the fields of the DataTables protocol', async () => {
        const response = await Movie.query().dataTable(
          request({ draw: 7, columns: ['id', 'title'], order: [[0, 'asc']], length: 3 }),
        );

        assert.deepEqual(Object.keys(response), ['draw', 'recordsTotal', 'recordsFiltered', 'data']);
        assert.equal(response.draw, 7);
        assert.equal(response.recordsTotal, 9);
        assert.equal(response.recordsFiltered, 9);
        assert.deepEqual(titles(response), ['Heat', 'Thief', 'Point Break']);
      });

      it('casts draw to an integer, as the protocol asks against XSS', async () => {
        const response = await Movie.query().dataTable(
          request({ draw: '3<script>alert(1)</script>', columns: ['title'] }),
        );
        assert.equal(response.draw, 3);

        const junk = await Movie.query().dataTable(request({ draw: '<b>', columns: ['title'] }));
        assert.equal(junk.draw, 0);
      });

      it('gives an empty page with zero counts when nothing matches, instead of throwing', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['title'], search: 'nothing like it' }),
        );

        assert.deepEqual(response.data, []);
        assert.equal(response.recordsFiltered, 0);
        assert.equal(response.recordsTotal, 9);
      });

      it('counts only when the page is full or a search is on', async () => {
        queries.length = 0;
        const short = await Movie.query()
          .where('genre', 'crime')
          .dataTable(request({ columns: ['title'], length: 5 }));
        assert.equal(queries.filter((sql) => /count\(/i.test(sql)).length, 0);
        assert.equal(short.recordsFiltered, 3);

        queries.length = 0;
        const full = await Movie.query().dataTable(request({ columns: ['title'], length: 3 }));
        assert.equal(queries.filter((sql) => /count\(/i.test(sql)).length, 1);
        assert.equal(full.recordsFiltered, 9);
      });

      it('serializes to the JSON that DataTables reads', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['id', 'title'], order: [[0, 'asc']], length: 1 }),
        );

        assert.deepEqual(JSON.parse(JSON.stringify(response)), {
          draw: 1,
          recordsTotal: 9,
          recordsFiltered: 9,
          data: [{ id: 1, title: 'Heat' }],
        });
      });
    });

    describe('columns', () => {
      it('selects only the requested columns of the columns option', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['title', 'budgetNotes', 'nope', { data: null }], length: 1 }),
        );

        assert.deepEqual(Object.keys(response.data[0]).sort(), ['title']);
      });

      it("doesn't search or order by a column outside the columns option", async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['title', { data: 'budgetNotes', search: 'secret 1' }], order: [[1, 'desc']] }),
        );

        assert.equal(response.recordsFiltered, 9);
        assert.equal(response.data.length, 5);
      });

      it('selects the id when no requested column is known', async () => {
        const response = await Movie.query().dataTable(request({ columns: ['nope'], length: 1 }));
        assert.deepEqual(Object.keys(response.data[0]), ['id']);
      });
    });

    describe('paging', () => {
      it('reads start and length', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['id', 'title'], order: [[0, 'asc']], start: 3, length: 2 }),
        );

        assert.deepEqual(titles(response), ['Strange Days', 'The Hurt Locker']);
        assert.equal(response.recordsFiltered, 9);
      });

      it('caps length at maxLength, also for -1 (all rows)', async () => {
        for (const length of [-1, 500, 0, 'many']) {
          const response = await Movie.query().dataTable(request({ columns: ['title'], length }));
          assert.equal(response.data.length, 5, `length ${length}`);
          assert.equal(response.recordsFiltered, 9);
        }
      });

      it('returns every row for -1 with maxLength Infinity', async () => {
        const AllMovies = class extends dataTable({ columns: ['title'], maxLength: Infinity })(Model) {
          static tableName = 'movies';
        };

        const response = await AllMovies.query().dataTable(request({ columns: ['title'], length: -1 }));
        assert.equal(response.data.length, 9);
        assert.equal(response.recordsFiltered, 9);
      });

      it('gives the count for a start past the last row', async () => {
        const response = await Movie.query().dataTable(request({ columns: ['title'], start: 50, length: 5 }));

        assert.deepEqual(response.data, []);
        assert.equal(response.recordsFiltered, 9);
      });
    });

    describe('ordering', () => {
      it('orders by several columns, then by id so pages are stable', async () => {
        const response = await Movie.query().dataTable(
          request({
            columns: ['year', 'title'],
            order: [
              [0, 'desc'],
              [1, 'asc'],
            ],
            length: 4,
          }),
        );

        assert.deepEqual(titles(response), ['The Hurt Locker', 'Collateral', 'ÉCLAIR', 'Under_score']);
      });

      it('leaves out columns that are not orderable, relations of many rows and unknown indexes', async () => {
        const response = await Movie.query().dataTable(
          request({
            columns: [{ data: 'title', orderable: false }, 'reviews[, ].stars', 'id'],
            order: [
              [0, 'desc'],
              [1, 'desc'],
              [9, 'desc'],
              [2, 'desc'],
            ],
            length: 2,
          }),
        );

        assert.deepEqual(titles(response), ['ÉCLAIR', 'Under_score']);
      });

      it('reads any direction other than desc as asc', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['id', 'title'], order: [[0, 'desc; drop table movies']], length: 1 }),
        );

        assert.deepEqual(titles(response), ['Heat']);
      });
    });

    describe('search', () => {
      it('finds each word in one of the searchable columns, case-insensitively', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['title', 'genre'], search: 'CRIME heat' }),
        );

        assert.deepEqual(titles(response), ['Heat']);
        assert.equal(response.recordsFiltered, 1);
        assert.equal(response.recordsTotal, 9);
      });

      it('keeps a quoted phrase as one word', async () => {
        const phrase = await Movie.query().dataTable(
          request({ columns: ['title'], search: '"hurt locker"' }),
        );
        assert.deepEqual(titles(phrase), ['The Hurt Locker']);

        const words = await Movie.query().dataTable(request({ columns: ['title'], search: '"locker hurt"' }));
        assert.deepEqual(titles(words), []);
      });

      it('searches numbers too', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['title', 'year'], order: [[0, 'asc']], search: '1995' }),
        );

        assert.deepEqual(titles(response), ['Heat', 'Strange Days']);
      });

      it('takes % and _ as text, not as wildcards', async () => {
        const percent = await Movie.query().dataTable(request({ columns: ['title'], search: '%' }));
        assert.deepEqual(titles(percent), ['100% Pure']);

        const underscore = await Movie.query().dataTable(request({ columns: ['title'], search: '_' }));
        assert.deepEqual(titles(underscore), ['Under_score']);

        const bang = await Movie.query().dataTable(request({ columns: ['title'], search: '!' }));
        assert.deepEqual(titles(bang), []);
      });

      it('leaves out the columns that are not searchable', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['title', { data: 'genre', searchable: false }], search: 'crime' }),
        );

        assert.deepEqual(titles(response), []);
      });

      it('matches no row when no column is searchable', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: [{ data: 'title', searchable: false }], search: 'heat' }),
        );

        assert.equal(response.recordsFiltered, 0);
      });

      it('applies the search of each column', async () => {
        const response = await Movie.query().dataTable(
          request({
            columns: [{ data: 'genre', search: 'crime' }, { data: 'title', search: 'e' }, 'id'],
            order: [[2, 'asc']],
          }),
        );

        assert.deepEqual(titles(response), ['Heat', 'Thief', 'Collateral']);
      });

      it('applies the fixed searches of DataTables 3, but not a function', async () => {
        const response = await Movie.query().dataTable(
          request({
            columns: [{ data: 'genre', fixed: [{ name: 'crimes', term: 'crime' }] }, 'title', 'id'],
            search: {
              value: '',
              regex: false,
              fixed: [
                { name: 'f', term: 'function' },
                { name: 'h', term: 'heat' },
              ],
            },
          }),
        );

        assert.deepEqual(titles(response), ['Heat']);
      });

      it('applies the search groups of DataTables 3', async () => {
        const response = await Movie.query().dataTable(
          request({
            columns: ['title', 'genre', 'id'],
            order: [[2, 'asc']],
            search: {
              value: '',
              regex: false,
              groups: [{ columns: [1], term: 'crime' }],
              groupsFixed: [{ columns: [0], name: 'with t', term: 't' }],
            },
          }),
        );

        assert.deepEqual(titles(response), ['Heat', 'Thief', 'Collateral']);
      });

      it("stays inside the query's own filters", async () => {
        const response = await Movie.query()
          .where('genre', 'crime')
          .dataTable(request({ columns: ['title', 'genre'], search: 'heat' }));

        assert.deepEqual(titles(response), ['Heat']);

        const outside = await Movie.query()
          .where('genre', 'war')
          .dataTable(request({ columns: ['title', 'genre'], search: 'heat' }));

        assert.deepEqual(titles(outside), []);
        assert.equal(outside.recordsTotal, 1);
      });

      it('counts recordsTotal with the filters of the query but without the search', async () => {
        const response = await Movie.query()
          .where('genre', 'crime')
          .dataTable(request({ columns: ['title'], search: 'e', length: 1 }));

        assert.equal(response.recordsTotal, 3);
        assert.equal(response.recordsFiltered, 3);
        assert.equal(response.data.length, 1);
      });
    });

    describe('relations', () => {
      it('loads a relation with only the requested columns of the relations option', async () => {
        const response = await Movie.query().dataTable(
          request({
            columns: ['id', 'title', 'director.name', 'director.email'],
            order: [[0, 'asc']],
            length: 1,
          }),
        );

        assert.deepEqual(response.data[0].director.toJSON(), { name: 'Michael Mann' });
      });

      it('loads all the columns of the relations option for the relation itself', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['id', 'reviews'], order: [[0, 'asc']], length: 1 }),
        );

        assert.deepEqual(
          response.data[0].reviews.map(({ stars, text }) => ({ stars, text })),
          [
            { stars: 5, text: 'Great heist' },
            { stars: 4, text: 'Long' },
          ],
        );
        assert.equal(response.data[0].reviews[0].reviewerEmail, undefined);
      });

      it('reads the array syntax of columns.data', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['id', 'actors[, ].name'], order: [[0, 'asc']], length: 1 }),
        );

        assert.deepEqual(response.data[0].actors.map((actor) => actor.name).sort(), [
          'Al Pacino',
          'Robert De Niro',
        ]);
        assert.equal(response.data[0].actors[0].email, undefined);
      });

      it("doesn't load a relation outside the relations option", async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['id', 'secrets.text', 'director.email'], order: [[0, 'asc']], length: 1 }),
        );

        assert.deepEqual(Object.keys(response.data[0]), ['id']);
      });
    });

    describe('relations in depth', () => {
      it('loads a path of relations with only the requested columns and the keys', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['id', 'director.agency.name'], order: [[0, 'asc']], length: 1 }),
        );
        const { director } = response.data[0];

        assert.deepEqual(director.agency.toJSON(), { name: 'Apex Talent' });
        assert.equal(director.name, undefined);
        assert.equal(director.email, undefined);
      });

      it('loads both levels when both are requested', async () => {
        const response = await Movie.query().dataTable(
          request({
            columns: ['id', 'director.name', 'director.agency.name'],
            order: [[0, 'asc']],
            length: 1,
          }),
        );

        assert.equal(response.data[0].director.name, 'Michael Mann');
        assert.equal(response.data[0].director.agency.name, 'Apex Talent');
      });

      it('searches the columns of a relation', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['id', 'title', 'director.name'], order: [[0, 'asc']], search: 'mann' }),
        );

        assert.deepEqual(titles(response), ['Heat', 'Thief', 'Collateral', 'ÉCLAIR']);
        assert.equal(response.recordsFiltered, 4);
        assert.equal(response.recordsTotal, 9);
      });

      it('gives a row once when many of its related rows match', async () => {
        const response = await Movie.query().dataTable(
          request({ columns: [{ data: 'title', searchable: false }, 'reviews[, ].text'], search: 'g' }),
        );

        assert.deepEqual(titles(response), ['Heat']);
        assert.equal(response.recordsFiltered, 1);
      });

      it('searches many-to-many relations and paths of relations', async () => {
        const actors = await Movie.query().dataTable(
          request({ columns: ['title', 'actors[, ].name'], search: 'pacino' }),
        );
        assert.deepEqual(titles(actors), ['Heat']);

        const agencies = await Movie.query().dataTable(
          request({
            columns: ['id', 'title', 'director.agency.name'],
            order: [[0, 'asc']],
            search: 'zenith',
          }),
        );
        assert.deepEqual(titles(agencies), [
          'Point Break',
          'Strange Days',
          'The Hurt Locker',
          '100% Pure',
          'Under_score',
        ]);
      });

      it('applies the search of a relation column', async () => {
        const response = await Movie.query().dataTable(
          request({
            columns: ['id', 'title', { data: 'director.name', search: 'bigelow' }],
            order: [[0, 'asc']],
            length: 2,
          }),
        );

        assert.deepEqual(titles(response), ['Point Break', 'Strange Days']);
        assert.equal(response.recordsFiltered, 5);
      });

      it("doesn't search a relation column outside the relations option", async () => {
        const response = await Movie.query().dataTable(
          request({ columns: ['director.email'], search: 'kb@example' }),
        );
        assert.equal(response.recordsFiltered, 0);
      });

      it('orders by a column of a relation of one row, also down a path', async () => {
        const byDirector = await Movie.query().dataTable(
          request({ columns: ['title', 'director.name'], order: [[1, 'desc']], length: 4 }),
        );
        assert.deepEqual(titles(byDirector), ['Heat', 'Thief', 'Collateral', 'ÉCLAIR']);

        const byAgency = await Movie.query().dataTable(
          request({ columns: ['title', 'director.agency.name'], order: [[1, 'asc']], length: 4 }),
        );
        assert.deepEqual(titles(byAgency), ['Heat', 'Thief', 'Collateral', 'ÉCLAIR']);
      });

      it('leaves out the relations that allowGraph() of the query leaves out', async () => {
        const response = await Movie.query()
          .allowGraph('director')
          .dataTable(
            request({
              columns: ['id', 'director.name', 'director.agency.name', 'reviews', 'actors[, ].name'],
              order: [[0, 'asc']],
              length: 1,
            }),
          );

        assert.deepEqual(Object.keys(response.data[0]).sort(), ['director', 'directorId', 'id']);
        assert.deepEqual(response.data[0].director.toJSON(), { name: 'Michael Mann' });

        const search = await Movie.query()
          .allowGraph('director')
          .dataTable(request({ columns: ['title', 'actors[, ].name'], search: 'pacino' }));
        assert.equal(search.recordsFiltered, 0);
      });

      it('checks the paths of the relations option', () => {
        assert.throws(
          () => dataTable({ columns: ['id'], relations: { 'director..agency': ['name'] } }),
          TypeError,
        );
        assert.throws(() => dataTable({ columns: ['id'], relations: { 'actors[0]': ['name'] } }), TypeError);
      });
    });

    describe('parameters', () => {
      const params = request({
        draw: 2,
        columns: ['id', 'title', 'genre'],
        order: [[1, 'desc']],
        search: 'crime',
        start: 1,
        length: 2,
      });

      it('reads the flat keys of a query string', async () => {
        const expected = await Movie.query().dataTable(params);
        const fromFlat = await Movie.query().dataTable(flat(params));
        const fromSearchParams = await Movie.query().dataTable(new URLSearchParams(flat(params)));

        assert.deepEqual(titles(expected), ['Heat', 'Collateral']);
        assert.deepEqual(JSON.stringify(fromFlat), JSON.stringify(expected));
        assert.deepEqual(JSON.stringify(fromSearchParams), JSON.stringify(expected));
      });

      it('reads lists that qs gives as objects, past 20 items', async () => {
        const columns = Object.fromEntries(
          Array.from({ length: 25 }, (_, i) => [String(i), { data: i === 21 ? 'title' : 'nope' }]),
        );
        const response = await Movie.query().dataTable({
          columns,
          order: { 0: { column: '21', dir: 'desc' } },
          length: '1',
        });
        const expected = await Movie.query().dataTable(
          request({ columns: ['title'], order: [[0, 'desc']], length: 1 }),
        );

        assert.deepEqual(response.data, expected.data);
        assert.deepEqual(Object.keys(response.data[0]), ['title']);
      });

      it('takes missing or broken parameters as the defaults', async () => {
        for (const value of [undefined, null, 'text', [], { columns: 'x', order: 5, search: [] }]) {
          const response = await Movie.query().dataTable(value);
          assert.equal(response.draw, 0);
          assert.equal(response.recordsTotal, 9);
          assert.deepEqual(Object.keys(response.data[0]), ['id']);
        }
      });

      it("doesn't let keys like __proto__ change any object", async () => {
        await Movie.query().dataTable({
          '__proto__[polluted]': 'yes',
          'columns[__proto__][polluted]': 'yes',
          'columns[0][constructor][prototype][polluted]': 'yes',
          'columns[0][data]': 'title',
        });

        assert.equal({}.polluted, undefined);
        assert.equal(Object.prototype.polluted, undefined);
      });

      it('caps the columns, orders and words of a request', async () => {
        const many = request({
          columns: Array.from({ length: 300 }, () => 'title'),
          order: Array.from({ length: 100 }, () => [0, 'asc']),
          search: Array.from({ length: 100 }, () => 'e').join(' '),
        });

        queries.length = 0;
        await Movie.query().dataTable(many);

        const sql = queries.find((query) => /from .movies./i.test(query) && !/count\(/i.test(query));
        // 10 words, each in the one distinct column.
        assert.equal((sql.match(/ i?like /gi) ?? []).length, 10);
        assert.equal((sql.match(/order by/gi) ?? []).length, 1);
      });
    });

    describe('the model class', () => {
      it('keeps the methods of a custom query builder', async () => {
        class MovieQueryBuilder extends Model.QueryBuilder {
          crime() {
            return this.where('genre', 'crime');
          }
        }

        class BaseMovie extends Model {
          static tableName = 'movies';
          static QueryBuilder = MovieQueryBuilder;
        }

        class CrimeMovie extends dataTable({ columns: ['title'] })(BaseMovie) {}

        const response = await CrimeMovie.query()
          .crime()
          .dataTable(request({ columns: ['title'] }));
        assert.equal(response.recordsFiltered, 3);
      });

      it('works in a transaction', async () => {
        await Movie.transaction(async (trx) => {
          await Movie.query(trx).insert({ title: 'Blackhat', genre: 'crime', year: 2015 });

          const response = await Movie.query(trx).dataTable(
            request({ columns: ['title'], search: 'blackhat' }),
          );

          assert.equal(response.recordsFiltered, 1);
          assert.equal(response.recordsTotal, 10);

          throw new Error('rollback');
        }).catch((error) => {
          if (error.message !== 'rollback') {
            throw error;
          }
        });
      });

      it('checks its options', () => {
        assert.throws(() => dataTable(), TypeError);
        assert.throws(() => dataTable({ columns: [] }), TypeError);
        assert.throws(() => dataTable({ columns: ['id'], relations: { director: [] } }), TypeError);
        assert.throws(() => dataTable({ columns: ['id'], maxLength: 0 }), TypeError);
        assert.throws(() => dataTable({ columns: ['id'], maxLength: '100' }), TypeError);
      });
    });
  });
}
