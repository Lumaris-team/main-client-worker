import test from 'node:test';
import assert from 'node:assert/strict';
import './resolve.mjs';
const {subjectGraphs}=await import('../src/backend/database/graphs.ts');

const document=overrides=>({
  version:1,title:'Étude de dérivée',description:'Domaine x réel',xLabel:'x',yLabel:'f(x)',
  xmin:-5,xmax:5,ymin:-2,ymax:8,a:1,b:0,c:0,probe:1,probe2:2,from:0,to:2,
  grid:true,axes:true,active:0,derivative:true,second:false,primitive:true,area:true,tangent:true,
  secant:false,limits:false,roots:true,extrema:true,inflections:false,variation:true,
  crossings:false,join:false,cobweb:false,
  series:[{kind:'function',name:'f',color:'#61e3ff',visible:true,expr:'x^2'}],...overrides
});
class FakeD1 {
  constructor(){this.subjectId=7;this.graphs='[]';this.beforeUpdate=null;}
  prepare(sql){
    const db=this;
    return {bind(...args){
      return {
        async first(){return sql.startsWith('SELECT graphs')&&args[0]===db.subjectId?{graphs:db.graphs}:null;},
        async run(){
          if(db.beforeUpdate){const callback=db.beforeUpdate;db.beforeUpdate=null;callback(db);}
          const [next,id,expected]=args;
          if(id!==db.subjectId||db.graphs!==expected)return {meta:{changes:0}};
          db.graphs=next;return {meta:{changes:1}};
        }
      };
    }};
  }
}

test('graphs are listed, created, updated and deleted using subject-scoped revision checks',async()=>{
  const db=new FakeD1();
  assert.deepEqual(await subjectGraphs(db,'graphs/list','POST',{subject_id:7}),{graphs:[]});
  const created=await subjectGraphs(db,'graphs/save','POST',{subject_id:7,document:document()});
  assert.equal(created.graphs.length,1);
  assert.equal(created.graphs[0].document.title,'Étude de dérivée');
  assert.equal(created.graphs[0].document.secant,false);
  const saved=created.graphs[0];
  const updated=await subjectGraphs(db,'graphs/save','POST',{subject_id:7,id:saved.id,revision:saved.revision,document:document({title:'Nouvelle étude'})});
  assert.equal(updated.graphs[0].document.title,'Nouvelle étude');
  assert.notEqual(updated.graphs[0].revision,saved.revision);
  const deleted=await subjectGraphs(db,'graphs/delete','POST',{subject_id:7,id:updated.id,revision:updated.graphs[0].revision});
  assert.deepEqual(deleted.graphs,[]);assert.equal(deleted.deleted,true);
  assert.equal(db.graphs,'[]');
});

test('stale revisions and a concurrent collection write never overwrite another graph',async()=>{
  const db=new FakeD1();
  const created=await subjectGraphs(db,'graphs/save','POST',{subject_id:7,document:document()});
  const current=created.graphs[0],stored=db.graphs;
  const conflict=await subjectGraphs(db,'graphs/save','POST',{subject_id:7,id:current.id,revision:'stale',document:document({title:'Perdu'})});
  assert.match(conflict.error,/collection a changé/);
  assert.equal(db.graphs,stored);
  db.beforeUpdate=target=>{target.graphs=JSON.stringify([{id:'other',revision:'other-rev',updated:new Date().toISOString(),document:document({title:'Écriture parallèle'})}]);};
  const raced=await subjectGraphs(db,'graphs/save','POST',{subject_id:7,id:current.id,revision:current.revision,document:document({title:'Écriture concurrente'})});
  assert.match(raced.error,/collection a changé/);
  assert.equal(JSON.parse(db.graphs)[0].id,'other');
});

test('invalid documents, methods, missing subjects and full collections fail without mutation',async()=>{
  const db=new FakeD1();
  assert.match((await subjectGraphs(db,'graphs/list','GET',{subject_id:7})).error,/incorrecte/);
  assert.match((await subjectGraphs(db,'graphs/list','POST',{subject_id:8})).error,/introuvable/);
  const invalid=await subjectGraphs(db,'graphs/save','POST',{subject_id:7,document:document({series:[]})});
  assert.match(invalid.error,/invalide/);assert.equal(db.graphs,'[]');
  const entries=Array.from({length:50},(_,i)=>({id:'graph-'+i,revision:'revision-'+i,updated:new Date().toISOString(),document:document({title:'Graphique '+i})}));
  db.graphs=JSON.stringify(entries);
  const full=await subjectGraphs(db,'graphs/save','POST',{subject_id:7,document:document({title:'Trop'})});
  assert.match(full.error,/Collection pleine/);assert.equal(JSON.parse(db.graphs).length,50);
});

test('corrupt persisted documents are preserved and reported instead of partially read',async()=>{
  const db=new FakeD1();db.graphs='{"unexpected":true}';
  const result=await subjectGraphs(db,'graphs/list','POST',{subject_id:7});
  assert.match(result.error,/Impossible de lire/);
  assert.equal(db.graphs,'{"unexpected":true}');
});
