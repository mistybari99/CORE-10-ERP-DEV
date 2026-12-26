import {R, C} from './ops-spec.ts';

// The lines of an order to make goods, checked before any database call; quantities stay decimal strings with the writer's own digits.
// Taken from the shelf: what, how much and from which place; the lot is the engine's (the first to expire). Made: the same, and what is printed on the goods.
// Spoiled: what and how much. Both lists of a yield may be empty: nothing good came out, or nothing was spoiled.
const QTY=/^(0|[1-9]\d{0,25})(\.\d{1,12})?$/,CODE=/^[A-Za-z0-9_.:/-]{1,160}$/,LOT=['lot_code','expiry_date'];
type Row=Record<string,unknown>;
type Is=(v:unknown)=>boolean;
const rows=(value:unknown,least:number,keys:string,uuid:Is,extra:readonly string[]=[]):Row[]|null=>Array.isArray(value)&&value.length>=least&&value.length<=1000&&
  value.every(l=>!!l&&typeof l==='object'&&!Array.isArray(l)&&Object.keys(l).filter(k=>!extra.includes(k)).sort().join()===keys&&uuid(l.item_id)&&uuid(l.uom_id)&&
    typeof l.qty==='string'&&QTY.test(l.qty)&&/[1-9]/.test(l.qty))?value as Row[]:null;
const day=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
export const validUseLines=(value:unknown,uuid:Is):boolean=>rows(value,1,'item_id,location_id,qty,uom_id',uuid)?.every(l=>uuid(l.location_id))??false;
export const validMadeLines=(value:unknown,uuid:Is):boolean=>rows(value,0,'item_id,location_id,qty,uom_id',uuid,LOT)?.every(l=>uuid(l.location_id)&&
  (l.lot_code===undefined?l.expiry_date===undefined:typeof l.lot_code==='string'&&CODE.test(l.lot_code))&&(l.expiry_date===undefined||day(l.expiry_date)))??false;
export const validSpoiledLines=(value:unknown,uuid:Is):boolean=>rows(value,0,'item_id,qty,uom_id',uuid)!==null;

const made={work_order_id:'uuid',output_lines:'made_lines',waste_lines:'spoiled_lines',actual_at:'instant',sheet_id:'uuid'} as const;
// Goods that become other goods, or the same goods in another lot: what goes in, what comes out, and what is lost on the way.
const change={method_version_id:'uuid',input_lines:'use_lines',output_lines:'made_lines',loss_lines:'spoiled_lines',actual_at:'instant',sheet_id:'uuid'} as const;
const undo={yield_id:'uuid',reason:'text',sheet_id:'uuid'} as const;

const recipe={business_id:'uuid',output_item_id:'uuid',revision:'revision',input_lines:'issue_lines',planned_yield:'quantity',effective_from:'instant'} as const;

export const PRODUCTION_OPS = {
  // C-211 (178): what one batch of a good is made of. Asked for at the tenant root, approved by other people, then published by the person who asked, with the
  // approval; the two send the same fields. A line has the fields of an issue: it names goods, never stock. A routing has no record yet and is not offered.
  recipes:R({business_id:'uuid?',item_id:'uuid?'}),
  request_recipe:{...C('PublishRecipeBOM',{...recipe,reason:'text',valid_until:'instant'}),requiresReads:['recipes']},
  publish_recipe:{...C('PublishRecipeBOM',{...recipe,review_id:'uuid'}),requiresReads:['recipes']},
  // PB2 (213, 214, 216; read 234): an order to make goods. It is released, its materials leave the shelf and may come back, what came out is written down. Where the recipe was
  // not followed or goods were spoiled, another person agrees to exactly that yield first; a yield is taken back and an order is cancelled only with another person as well.
  // The numbers of the lines are made in the adapter and the amount of an approval comes from the books: nobody types them.
  work_orders:R({site_id:'uuid?',after_work_order_id:'uuid?',show:'key?'}),
  release_work_order:{...C('ReleaseWorkOrder',{bom_version_id:'uuid',output_item_id:'uuid',planned_qty:'decimal',planned_start:'instant',site_id:'uuid'}),requiresReads:['work_orders']},
  consume_inputs:{...C('ConsumeInputs',{work_order_id:'uuid',lines:'use_lines',actual_at:'instant',sheet_id:'uuid'}),requiresReads:['work_orders']},
  return_inputs:{...C('ReturnInputs',{work_order_id:'uuid',issue_ref:'uuid',lines:'arrival_lines',actual_at:'instant',sheet_id:'uuid'}),requiresReads:['work_orders']},
  record_yield:{...C('RecordYield',made),requiresReads:['work_orders']},
  request_yield_approval:{...C('RecordYield',{...made,valid_until:'instant'}),requiresReads:['work_orders']},
  // Cancelling is asked for, and later done by the same person, at the workspace root; the two send the same reason.
  request_work_order_cancellation:{...C('CancelWorkOrder',{work_order_id:'uuid',reason:'text',valid_until:'instant'}),requiresReads:['work_orders']},
  cancel_work_order:{...C('CancelWorkOrder',{work_order_id:'uuid',reason:'text',review_id:'uuid'}),requiresReads:['work_orders']},
  request_yield_reversal_approval:{...C('ReverseYield',{...undo,valid_until:'instant'}),requiresReads:['work_orders']},
  reverse_yield:{...C('ReverseYield',undo),requiresReads:['work_orders']},
  // C-038: no recipe says that these goods may become those, so another person always agrees to exactly this entry first. The rule (method_version_id) is the one the
  // read shows; the lot that leaves, the numbers of the lines and the amount of the approval are worked out here and in the books: nobody types them.
  transformations:R({site_id:'uuid?',after_transformation_id:'uuid?'}),
  request_transform_approval:{...C('TransformLot',{...change,valid_until:'instant'}),requiresReads:['transformations']},
  transform_lot:{...C('TransformLot',change),requiresReads:['transformations']},
};
