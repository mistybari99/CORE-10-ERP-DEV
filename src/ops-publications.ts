import type {OpSpec} from './ops-spec.ts';

const publication={
  attribute_schema_id:'uuid',subject_kind:['mdm.party','mdm.item_variant'],scope_id:'uuid',effective_from:'instant'
} as const;
export const PUBLICATION_OPS={
  master_attributes:{kind:'read',outcome:'SUPPORTED',fields:{}},
  // Both commands need the read: it is their pick list, and the route asks it whether this caller may publish at all.
  request_attribute_publication:{kind:'command',outcome:'SUPPORTED',action:'PublishMasterAttribute',requiresReads:['master_attributes'],
    fields:{...publication,reason:'text',valid_until:'instant'}},
  publish_master_attribute:{kind:'command',outcome:'SUPPORTED',action:'PublishMasterAttribute',requiresReads:['master_attributes'],
    fields:{...publication,review_id:'uuid'}}
} satisfies Record<string,OpSpec>;
