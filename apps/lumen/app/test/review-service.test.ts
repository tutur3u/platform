import { beforeEach,afterEach,test,expect } from 'bun:test';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { RelationshipStore } from '../src/db/relationships';
import { ReviewService } from '../src/review/service';

let store: Store;
let links: RelationshipStore;
let review: ReviewService;
beforeEach(()=>{
  store=new Store(openDatabase(':memory:'));
  links=new RelationshipStore(store.db,store.links);
  review=new ReviewService(store,links);
});
afterEach(()=>store.db.close());

function seed() {
  store.createRecords('default-notes',[
    {title:'Orion Observatory',body:'Measure the night sky'},
    {title:'Proposal',body:'Meet with Orion Observatory tomorrow.'},
    {title:'Stonehaven Library',body:'A rare collection of books'},
    {title:'Fundraiser',body:'Invite Stonehaven Library to participate.'},
  ]);
  return review.report().items.filter(i=>i.kind==='connect' && i.strong);
}
test('review batches are revision bound, atomic and do not restore removed links',()=>{
  const items=seed();
  const keys=items.map(i=>i.key);
  expect(keys.length).toBe(2);
  const receipt=review.change({action:'apply',keys});
  expect(links.edges().length).toBe(2);
  expect(()=>review.change({action:'apply',keys})).toThrow();
  expect(review.change(receipt.undo).changed).toBe(2);
  expect(links.edges()).toHaveLength(0);
  expect(review.report().items.some(i=>i.kind==='connect')).toBe(false);
});
test('new edits make batch approval stale and do not erase a relabel on undo',()=>{
  const [a,b]=seed();
  store.updateRecord(b!.left.id,{title:'Changed',body:'Unrelated'});
  expect(()=>review.change({action:'apply',keys:[a!.key,b!.key]})).toThrow();
  expect(links.edges()).toHaveLength(0);
  const receipt=review.change({action:'apply',keys:[a!.key]});
  links.relabel(links.edges()[0]!.id,'Carefully reviewed');
  expect(()=>review.change(receipt.undo)).toThrow();
  expect(links.edges()[0]!.label).toBe('Carefully reviewed');
});
test('duplicates copy only explicit fields, retain the other record and reject stale comparisons',()=>{
  store.createRecords('default-notes',[{title:'Northwind Atlas',body:'A'},{title:'Northwind Atlas',body:'B'}]);
  const pair=review.report().items.find(i=>i.kind==='duplicate')!;
  const diff=review.compare(pair.key);
  expect(diff.fields.map(f=>f.key)).toEqual(['body']);
  const before=store.getRecord(pair.right!.id);
  const edit={action:'consolidate',keys:[pair.key],keep:'left',copy:['body']};
  review.change(edit);
  expect(store.getRecord(pair.left.id).data).toEqual(before.data);
  expect(store.getRecord(pair.right!.id)).toEqual(before);
  expect(()=>review.change(edit)).toThrow();
});
test('dismissal persists across instances and can be reversed',()=>{
  const [item]=seed();
  const r=review.change({action:'dismiss',keys:[item!.key]});
  expect(new ReviewService(store,links).report().items.some(i=>i.key===item!.key)).toBe(false);
  review.change(r.undo);
  expect(review.report().items.some(i=>i.key===item!.key)).toBe(true);
  expect(()=>review.change({action:'apply',keys:Array(51).fill(item!.key)})).toThrow();
});
