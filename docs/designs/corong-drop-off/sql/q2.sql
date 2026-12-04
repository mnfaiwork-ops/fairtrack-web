set default_transaction_read_only=on;
\pset format unaligned
\pset fieldsep '|'
create or replace temp view x as select 1; -- noop guard (will fail, ignored)
