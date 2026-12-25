import {R, C} from './ops-spec.ts';

const recipe={business_id:'uuid',output_item_id:'uuid',revision:'revision',input_lines:'issue_lines',planned_yield:'quantity',effective_from:'instant'} as const;

export const PRODUCTION_OPS = {
  // C-211 (178): what one batch of a good is made of. Asked for at the tenant root, approved by other people, then published by the person who asked, with the
  // approval; the two send the same fields. A line has the fields of an issue: it names goods, never stock. A routing has no record yet and is not offered.
  recipes:R({business_id:'uuid?',item_id:'uuid?'}),
  request_recipe:{...C('PublishRecipeBOM',{...recipe,reason:'text',valid_until:'instant'}),requiresReads:['recipes']},
  publish_recipe:{...C('PublishRecipeBOM',{...recipe,review_id:'uuid'}),requiresReads:['recipes']},
};
