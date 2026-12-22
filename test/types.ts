// Checked with `tsc -p .`: each line must compile, and each
// `@ts-expect-error` must be an error.

import { type DefaultQueryBuilderState, Model, QueryBuilder, type QueryBuilderState } from 'objection';

import dataTable = require('objection-datatables');

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
declare function expectType<T extends true>(value: T): void;

class Person extends Model {
  static tableName = 'people';
  id!: number;
  name!: string;
}

export class Movie extends dataTable({
  columns: ['id', 'title', 'year'],
  relations: { director: ['name'] },
  maxLength: 50,
})(Model) {
  static tableName = 'movies';
  id!: number;
  title!: string;
  year!: number;
  director?: Person;

  static relationMappings = () => ({
    director: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: { from: 'movies.directorId', to: 'people.id' },
    },
  });
}

declare const query: Record<string, unknown>;

export async function reply() {
  const response = await Movie.query().where('year', '>', 1990).dataTable(query);

  expectType<Equal<typeof response.draw, number>>(true);
  expectType<Equal<typeof response.recordsTotal, number>>(true);
  expectType<Equal<typeof response.recordsFiltered, number>>(true);
  expectType<Equal<(typeof response.data)[number]['title'], string>>(true);

  // The methods of the query builder stay, before and after.
  const ordered = await Movie.query().dataTable(new URLSearchParams()).where('year', 1995);
  expectType<Equal<(typeof ordered.data)[number]['year'], number>>(true);

  await Movie.query().dataTable(undefined);

  // @ts-expect-error: the parameters are an object.
  Movie.query().dataTable('draw=1');
  // @ts-expect-error: the columns are needed.
  dataTable({});
  // @ts-expect-error: the relations map names to lists of columns.
  dataTable({ columns: ['id'], relations: { director: 'name' } });
  // @ts-expect-error: no such method.
  Person.query().dataTable(query);

  return response;
}

// A custom query builder keeps its methods.
class MovieQueryBuilder<
  M extends Model,
  R = M[],
  S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
> extends QueryBuilder<M, R, S> {
  declare '~rebind': MovieQueryBuilder<this['~M'], this['~R'], this['~S']>;
  recent(): this {
    return this.where('year', '>', 2000);
  }
}

class BaseMovie extends Model {
  static tableName = 'movies';
  static get QueryBuilder() {
    return MovieQueryBuilder;
  }
  declare QueryBuilderType: MovieQueryBuilder<this>;
  title!: string;
}

export class RecentMovie extends dataTable({ columns: ['title'] })(BaseMovie) {}

export async function custom() {
  const response = await RecentMovie.query().recent().dataTable(query);
  await RecentMovie.query().dataTable(query).recent();
  expectType<Equal<(typeof response.data)[number]['title'], string>>(true);
  return response;
}

// The default import of an ES module gets the same function.
export const sameFunction: typeof dataTable = dataTable.default;
