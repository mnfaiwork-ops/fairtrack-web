with v as (
 select o.id, o.customer_id, (o.order_at at time zone 'Asia/Jakarta')::date d, coalesce(o.finance_value,o.total) val,
  row_number() over (partition by o.customer_id order by o.order_at, o.id) n
 from orders o
 where o.brand='amura' and o.customer_id is not null and coalesce(o.status_order,'') not in ('cancelled','returned','request_return')
   and (o.order_at at time zone 'Asia/Jakarta')::date <= date '2026-12-04'),
cmax as (select customer_id, max(n) mx, max(d) last_d from v group by 1),
first as (select customer_id, d d1, date_trunc('month', d)::date m from v where n=1),
gates(gate,entry,need) as (values (1,1,2),(2,2,3),(3,3,4),(4,4,6)),
b as (
 select g.gate, e.customer_id, f.m, f.d1, e.id eid, e.d ed, nx.d nd, nx.val nval,
  case when c.mx >= g.need then 'naik' when date '2026-12-04'-c.last_d>90 then 'drop' else 'jalan' end st
 from gates g join v e on e.n=g.entry join cmax c on c.customer_id=e.customer_id join first f on f.customer_id=e.customer_id
 left join v nx on nx.customer_id=e.customer_id and nx.n=g.entry+1)
