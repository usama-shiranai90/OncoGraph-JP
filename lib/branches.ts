import { pool } from "./db";
// Follow only ingredient, listing and identifier assertions. Category siblings
// and other regimens cannot enter this projection through shared codes.
export async function branches(batch: string, id: string) {
  return (
    await pool.query(
      `
with seeds as (
 select id, array[]::uuid[] steps,null::text route from entities where batch=$1 and id=$2 and kind in ('Ingredient','Listed substance')
 union all select r.target,array[r.id],e.raw->>'投与経路 / Route' from relationships r join evidence_references e on e.batch=r.batch and e.id=r.ref where r.batch=$1 and r.source=$2 and r.kind in ('Contains','PDF name match','PDF ingredient candidate')
), links as (
 select s.id ingredient,r.target endpoint,s.steps||r.id steps from seeds s join relationships r on r.batch=$1 and r.source=s.id and r.kind in ('Ingredient name match','Biosimilar listing','Price listing','RxNorm name match')
 join evidence_references ev on ev.batch=r.batch and ev.id=r.ref
 where r.kind='RxNorm name match' or s.route is null
 or ev.raw->>'dosageGroup'=case s.route when '経口 / Oral' then '内用薬' when '静注 / IV' then '注射薬' when '皮下注 / SC' then '注射薬' end
 union all select s.id,a.target,s.steps||r.id||a.id from seeds s join relationships r on r.batch=$1 and r.source=s.id and r.kind='Translation match' join relationships a on a.batch=$1 and a.source=r.target and a.kind='ATC property'
), products as (
 select l.ingredient,p.source product,l.endpoint listing,l.steps||p.id steps from links l join relationships p on p.batch=$1 and p.target=l.endpoint and p.kind='Listed as'
), choices as (
 select ingredient,endpoint,steps,null::uuid product from links
 union all select ingredient,product,steps,product from products
 union all select p.ingredient,r.target,p.steps||r.id,p.product from products p join relationships r on r.batch=$1 and r.source=p.product and r.kind like 'Has %' join evidence_references ev on ev.batch=r.batch and ev.id=r.ref join entities listing on listing.batch=r.batch and listing.id=p.listing and listing.code=ev.raw->>'NHI'
)
select i.ja ingredient,i.en english,n.kind,n.code,n.ja label,p.ja product,p.code hot9,c.steps
from choices c join entities i on i.batch=$1 and i.id=c.ingredient join entities n on n.batch=$1 and n.id=c.endpoint left join entities p on p.batch=$1 and p.id=c.product
order by i.ja,n.kind,n.code,p.code limit 5001`,
      [batch, id],
    )
  ).rows;
}
