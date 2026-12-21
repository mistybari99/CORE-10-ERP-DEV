import {R, C, H} from './ops-spec.ts';

export const REVIEW_OPS = {
  // ---- B02 catch-up: the review queue (read UI-08) and the merged ReviewAction writer (052 api.review_action). The row fills the request's
  // version, stage, payload hash and route exactly as read; the writer compares each again. Evidence ids are not offered (sent empty).
  reviews:R(),
  review_approve:C('ReviewAction',{request_id:'uuid',reason:'text',expected_request_version:'int',review_stage_key:'key',request_payload_hash:'hash',route_version_id:'uuid',stage_assignment_id:'uuid'}),
  review_reject:C('ReviewAction',{request_id:'uuid',reason:'text',expected_request_version:'int',review_stage_key:'key',request_payload_hash:'hash',route_version_id:'uuid',stage_assignment_id:'uuid'}),
  // B02 catch-up, slice B02-I: the other two ReviewAction decisions (052). RETURN sends the request back to the requester; ACKNOWLEDGE records
  // that the reviewer saw it, never counts towards the quorum and never moves the request.
  review_return:C('ReviewAction',{request_id:'uuid',reason:'text',expected_request_version:'int',review_stage_key:'key',request_payload_hash:'hash',route_version_id:'uuid',stage_assignment_id:'uuid'}),
  review_acknowledge:C('ReviewAction',{request_id:'uuid',reason:'text',expected_request_version:'int',review_stage_key:'key',request_payload_hash:'hash',route_version_id:'uuid',stage_assignment_id:'uuid'}),
  // B02 catch-up, slice B02-I: "My requests" (read UI-14) and TransitionRequest (052, C/189): the requester withdraws their own open request;
  // any TransitionRequest holder marks a request expired once its review window has passed (the writer rechecks the clock at commit).
  // RETURN through TransitionRequest is not decided (the writer holds it: a reviewer returns a request with ReviewAction RETURN). The public
  // AdoptRequest has no handler: an approval is used only inside the owning step's own writer (e.g. B04 "use the approval").
  my_requests:R(),
  withdraw_request:C('TransitionRequest',{request_id:'uuid',expected_version:'int',reason:'text'}),
  expire_request:C('TransitionRequest',{request_id:'uuid',expected_version:'int',reason:'text'}),
  return_request:H('TransitionRequest','REVIEWER_RETURNS_REQUEST'),
  adopt_request:H('AdoptRequest','ADOPTED_BY_ITS_OWN_STEP'),
};
