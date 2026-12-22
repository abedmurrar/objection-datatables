'use strict';

// The databases of the tests: DATABASES=sqlite,mysql,mariadb,postgres picks
// them (SQLite only by default). The servers are those of docker-compose.yml.

const Knex = require('knex');

const DATABASE = 'objection_datatables_test';

const servers = {
  sqlite: () => ({
    client: 'sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  }),
  mysql: () => mysql(process.env.MYSQL_PORT ?? 3316),
  mariadb: () => mysql(process.env.MARIADB_PORT ?? 3317),
  postgres: () => ({
    client: 'pg',
    connection: {
      host: '127.0.0.1',
      port: Number(process.env.PGPORT ?? 5442),
      user: 'postgres',
      database: 'postgres',
    },
  }),
};

function mysql(port) {
  return {
    client: 'mysql2',
    connection: { host: '127.0.0.1', port: Number(port), user: 'root', charset: 'utf8mb4' },
  };
}

function databases() {
  const names = (process.env.DATABASES ?? 'sqlite').split(',').map((name) => name.trim());

  for (const name of names) {
    if (!(name in servers)) {
      throw new Error(`Unknown database ${name}: use ${Object.keys(servers).join(', ')}`);
    }
  }

  return names;
}

// A knex for a database of its own on the server.
async function connect(name) {
  const config = servers[name]();

  if (name === 'sqlite') {
    return Knex(config);
  }

  const admin = Knex(config);

  try {
    if (name === 'postgres') {
      const { rows } = await admin.raw('select 1 from pg_database where datname = ?', [DATABASE]);

      if (rows.length === 0) {
        await admin.raw('create database ??', [DATABASE]);
      }
    } else {
      await admin.raw('create database if not exists ?? character set utf8mb4', [DATABASE]);
    }
  } finally {
    await admin.destroy();
  }

  return Knex({ ...config, connection: { ...config.connection, database: DATABASE } });
}

module.exports = { databases, connect };
