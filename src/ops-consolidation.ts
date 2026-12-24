import {H} from './ops-spec.ts';

export const CONSOLIDATION_OPS = {
  // UI-B04-S12 (078): every command HELD by its writer; the key is the writer's own hold key
  b04_define_consolidation_perimeter:H('DefineConsolidationPerimeter','HELD_CONTRACT'),
  b04_generate_consolidated_close:H('GenerateConsolidatedClose','POSTING_NOT_ADMITTED'),
  b04_match_intercompany:H('MatchIntercompany','POSTING_NOT_ADMITTED'),
  b04_recognize_asset_effect:H('RecognizeAssetEffect','FORWARD_LINK_HELD'),
  b04_prepare_asset_effect_basis:H('PrepareAssetEffectBasis','FORWARD_LINK_HELD'),
  b04_publish_asset_book_version:H('PublishAssetBookVersion','FORWARD_LINK_HELD'),
};
