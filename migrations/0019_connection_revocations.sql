create table connection_revocations (
  id text primary key,
  revision text not null,
  service text not null,
  connection_name text not null,
  value text not null,
  created_at text not null
);
