with v as (
 select o.id, o.brand, o.customer_id, (o.order_at at time zone 'Asia/Jakarta')::date d,
  nullif(trim(o.cs_retention_name),'') csr, nullif(trim(o.cs_new_name),'') csn, o.product_summary ps,
  to_char(((o.order_at at time zone 'Asia/Jakarta') + interval '10 hours')::date + case when extract(dow from ((o.order_at at time zone 'Asia/Jakarta') + interval '10 hours')::date)=0 then 1 else 0 end,'YYYY-MM-DD') bday,
  row_number() over (partition by o.customer_id order by o.order_at, o.id) n
 from orders o
 where o.brand='amura' and o.customer_id is not null and coalesce(o.status_order,'') not in ('cancelled','returned','request_return')
   and (o.order_at at time zone 'Asia/Jakarta')::date <= date '2026-12-04'),
cmax as (select customer_id, max(n) mx, max(d) last_d from v group by 1),
gates(gate,entry,need) as (values ('1 New→Developing',1,2),('2 2x→3x',2,3),('3 3x→Active',3,4),('4 Active→Loyal',4,6)),
b as (
 select g.gate, e.customer_id, e.d ed, e.ps,
  case when g.entry=1 then coalesce((select min(l.cs_retention_name) from cs_new_list l where l.is_active and lower(trim(l.cs_new_name))=lower(e.csn)
        and (l.brand is null or l.brand='both' or l.brand='amura') and (l.valid_from is null or e.bday>=l.valid_from) and (l.valid_until is null or e.bday<=l.valid_until)), e.csr, '(belum ter-assign)')
       else coalesce(e.csr,'(belum ter-assign)') end cs,
  case when c.mx>=g.need then 'naik' when date '2026-12-04'-c.last_d>90 then 'drop' else 'jalan' end st
 from gates g join v e on e.n=g.entry join cmax c on c.customer_id=e.customer_id
 where e.customer_id in (select customer_id from v where n=1 and d between date '2026-06-01' and date '2026-08-31'))
