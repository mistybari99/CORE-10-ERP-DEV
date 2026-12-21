import type {OpSpec} from './workspace-console-route.ts';

const publication={
  attribute_schema_id:'uuid',subject_kind:['mdm.party','mdm.item_variant'],scope_id:'uuid',effective_from:'instant'
} as const;
export const PUBLICATION_OPS={
  attribute_publications:{kind:'read',outcome:'SUPPORTED',fields:{}},
  request_attribute_publication:{kind:'command',outcome:'SUPPORTED',action:'PublishMasterAttribute',
    fields:{...publication,reason:'text',valid_until:'instant'}},
  publish_master_attribute:{kind:'command',outcome:'SUPPORTED',action:'PublishMasterAttribute',
    fields:{...publication,review_id:'uuid'}}
} satisfies Record<string,OpSpec>;
