import type {
  AnyModelConstructor,
  DefaultQueryBuilderState,
  Model,
  QueryBuilder,
  QueryBuilderState,
  RebindQueryBuilder,
} from 'objection';

/**
 * Returns a mixin that adds `dataTable(params)` to the query builder of a
 * model class: server-side processing for DataTables.
 *
 * ```ts
 * class Movie extends dataTable({
 *   columns: ['id', 'title', 'year'],
 *   relations: { director: ['name'] },
 * })(Model) {
 *   static tableName = 'movies';
 * }
 *
 * app.get('/movies', async (req, res) => {
 *   res.json(await Movie.query().dataTable(req.query));
 * });
 * ```
 */
declare function dataTable(
  options: dataTable.DataTableOptions,
): <MC extends AnyModelConstructor>(modelClass: MC) => dataTable.DataTableModelClass<MC>;

declare namespace dataTable {
  export { dataTable, dataTable as default };

  export interface DataTableOptions {
    /**
     * The columns of the table that a request can select, order by and
     * search. A column outside this list is left out.
     */
    columns: readonly string[];
    /**
     * The relations that a request can load, search and order by, each with
     * the columns of the related table that it can read. A key can be a path
     * of relations: `{ director: ['name'], 'director.agency': ['name'] }`.
     */
    relations?: Readonly<Record<string, readonly string[]>>;
    /**
     * The most rows of one page, also for a `length` of -1 (all rows).
     * Defaults to 100. `Infinity` lets -1 load every row.
     */
    maxLength?: number;
  }

  /**
   * The parameters that DataTables sends: `req.query` or `req.body`, nested
   * like `qs` and JSON give them or with flat keys like `columns[0][data]`, or
   * `URLSearchParams`.
   */
  export type DataTableParams = object | null | undefined;

  /** The reply that DataTables reads. */
  export interface DataTableResponse<T> {
    /** The `draw` of the request, as an integer. */
    draw: number;
    /** The rows of the query, without the search of the request. */
    recordsTotal: number;
    /** The rows of the query that match the search of the request. */
    recordsFiltered: number;
    /** The rows of the page. */
    data: T[];
  }

  /**
   * The query builder of a model with the plugin. At runtime it extends the
   * query builder class of the model, so its custom methods stay.
   */
  export interface DataTableQueryBuilder<
    M extends Model,
    R = M[],
    S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
  > extends QueryBuilder<M, R, S> {
    '~rebind': DataTableQueryBuilder<this['~M'], this['~R'], this['~S']>;

    /**
     * Selects, searches, orders and pages the rows for a request of
     * DataTables, loads the requested relations, and resolves to the reply
     * that DataTables reads.
     */
    dataTable(
      params: DataTableParams,
    ): RebindQueryBuilder<this, this['ModelType'], DataTableResponse<this['~state']['item']>, this['~state']>;
  }

  /** What the plugin adds to an instance of a model class. */
  export interface DataTableModel {
    QueryBuilderType: DataTableQueryBuilder<this & Model, (this & Model)[]>;
  }

  /** The model class that the plugin returns. */
  export type DataTableModelClass<MC extends AnyModelConstructor> = Pick<MC, keyof MC> & {
    new (...args: any[]): InstanceType<MC> & DataTableModel;
    QueryBuilder: {
      new (...args: any[]): DataTableQueryBuilder<any>;
      prototype: DataTableQueryBuilder<any>;
    };
  };
}

export = dataTable;
