-- #237. A site-scoped selector for migration 103, independent of the held PO path.
-- H-21.12, H-21.29 (C10-REVIEW on #410): the tenant's root Owner reads the purchase history of every site of his, also after the site was
-- closed or its business moved to another legal entity. A closed site has no live scope chain, so for an Owner read the sites are taken from
-- the scope registry under the place he selected, not from the live chain; each closed site is marked 'closed' and can_request is false.
-- Nothing changes for staff: every site returned to them still needs a live chain and a current exact grant. No write is widened: the 103
-- writer and the preflight of the route still refuse a closed site.
-- Without a live synthetic marker the row policies hide every request; the read answers HELD then, never an empty complete history.
CREATE FUNCTION api.ui_purchase_requests(p_subject text,p_tenant uuid,p_scope uuid,p_site uuid,p_option_site uuid DEFAULT NULL,p_page integer DEFAULT 0,p_request uuid DEFAULT NULL,p_after uuid DEFAULT NULL,p_business uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    old_context text:=current_setting('c10.aud_tenant',true);
    stamp timestamptz:=statement_timestamp();
    owner_read boolean;
    leaf record;
    here iam.scope_registry;
    allowed boolean:=false;
    sites jsonb:='[]';
    more_sites boolean:=false;
    can_request boolean;
    member_id uuid;
    anchor_at timestamptz;
    selected_site_scope uuid;
    narrow_staff boolean;
    skip_sites bigint:=p_page::bigint*200;
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    owner_read:=api._ui_owner_reads(p_subject,p_tenant,p_scope);
    PERFORM api._aud_context(p_tenant);
    -- Server-side preflight can narrow the picker to one exact site. Never
    -- infer authority from membership in the first page of a bounded list.
    IF p_page IS NULL OR p_page<0 OR (p_page<>0 AND p_option_site IS NOT NULL)
       OR (p_request IS NOT NULL AND (p_site IS NULL OR p_page<>0))
       OR (p_after IS NOT NULL AND (p_site IS NULL OR p_page<>0 OR p_request IS NOT NULL))
       OR (p_site IS NOT NULL AND p_option_site IS NOT NULL) THEN
        RAISE EXCEPTION 'conflicting purchase selectors' USING ERRCODE='22023';
    END IF;
    -- The catalog supplies no site. Offer only the sites the caller can read and the minimal goods picker.
    -- A SITE in a SITE chain can only be the leaf itself (051). Exclude
    -- siblings before expanding chains, never use this lookup as a grant.
    SELECT * INTO here FROM iam.scope_registry WHERE tenant_id=p_tenant AND id=p_scope;
    selected_site_scope:=CASE WHEN here.scope_kind='SITE' THEN here.id END;
    -- 051 requires a leaf ALLOW while inheritance is OFF. Only narrow broad
    -- staff lists. Historical, denied and delegated candidates still need
    -- the full live proof. Owner visibility and exact-site calls stay intact.
    narrow_staff:=NOT owner_read AND selected_site_scope IS NULL
        AND p_site IS NULL AND p_option_site IS NULL AND iam.scope_inheritance_mode()='OFF';
    FOR leaf IN
        WITH candidates AS MATERIALIZED (
            -- one row per site and legal entity; the current one first
            SELECT sr.id,sr.tenant_id,sr.business_id,sr.entity_id,sr.site_id,
                   row_number() OVER (PARTITION BY sr.site_id ORDER BY sr.valid_to DESC NULLS FIRST,sr.valid_from DESC,sr.id) AS n
              FROM iam.scope_registry sr
             WHERE sr.tenant_id=p_tenant AND sr.scope_kind='SITE'
               AND (selected_site_scope IS NULL OR sr.id=selected_site_scope)
               AND (p_business IS NULL OR sr.business_id=p_business)
               AND (p_site IS NULL OR sr.site_id=p_site)
               AND (p_option_site IS NULL OR sr.site_id=p_option_site)
               AND (NOT narrow_staff OR sr.id IN (
                   SELECT g.scope_id FROM iam._tenant_actor(p_subject,p_tenant) a
                     JOIN iam.authority_grant g ON g.tenant_id=p_tenant AND g.membership_id=a.membership_id
                    WHERE g.action_key='RecordPurchaseRequestSynthetic' AND g.effect='ALLOW'))
        )
        SELECT s.id,s.business_id,s.entity_id,s.site_id,o.name,org.site_state(p_tenant,s.site_id,stamp)='CLOSED' AS closed FROM candidates s
          JOIN org.site o ON o.tenant_id=s.tenant_id AND o.id=s.site_id AND o.business_id=s.business_id
         WHERE CASE WHEN owner_read THEN s.n=1 AND (here.scope_kind='TENANT' OR (here.scope_kind='ENTITY' AND s.entity_id=here.entity_id)
                         OR (here.scope_kind='BUSINESS' AND s.business_id=here.business_id) OR s.id=here.id)
                    ELSE EXISTS (SELECT FROM iam.scope_chain(p_tenant,s.id) c WHERE c.scope_id=p_scope) END
         ORDER BY o.name,s.site_id
    LOOP
        -- Owner read access alone does not confer the site action. Prove the
        -- action on every returned choice without minting a decision.
        member_id:=NULL;
        IF NOT owner_read THEN
            BEGIN
                SELECT proof.membership_id INTO member_id
                  FROM api._prove_scoped(p_subject,p_tenant,leaf.id,'RecordPurchaseRequestSynthetic') proof;
            EXCEPTION WHEN insufficient_privilege THEN CONTINUE;
            END;
        END IF;
        allowed:=true;
        EXIT WHEN p_site IS NOT NULL;
        IF skip_sites>0 THEN
            skip_sites:=skip_sites-1;
            CONTINUE;
        END IF;
        -- Only authorized sites count toward the cap, and the probe is never returned.
        IF jsonb_array_length(sites)=200 THEN
            more_sites:=true;
            EXIT;
        END IF;
        can_request:=false;
        BEGIN
            IF owner_read THEN
                SELECT proof.membership_id INTO member_id
                  FROM api._prove_scoped(p_subject,p_tenant,leaf.id,'RecordPurchaseRequestSynthetic') proof;
            END IF;
            -- Reuse 103 for live site, business, resource and membership checks.
            -- A refusal of the action does not remove an authorized history read.
            PERFORM pur.require_manual_authority(p_subject,p_tenant,leaf.entity_id,leaf.site_id,
                leaf.id,member_id,sas.live_synthetic_marker());
            can_request:=true;
        EXCEPTION
            WHEN insufficient_privilege THEN can_request:=false;
            WHEN object_not_in_prerequisite_state THEN
                IF p_option_site IS NOT NULL THEN RAISE; END IF;
                can_request:=false;
        END;
        sites:=sites||jsonb_build_array(jsonb_build_object('kind','SITE','site_id',leaf.site_id,
            'entity_id',leaf.entity_id,'business_id',leaf.business_id,'site_label',leaf.name,'closed',leaf.closed,'can_request',can_request));
    END LOOP;
    -- A site or business that is not his is refused to the Owner like to anyone. With no site at all he gets an empty list.
    IF NOT allowed AND (NOT owner_read OR p_site IS NOT NULL OR (p_business IS NOT NULL
         AND (NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business)
              OR (here.business_id IS NOT NULL AND here.business_id<>p_business)
              OR (here.scope_kind='ENTITY' AND NOT EXISTS (SELECT FROM org.business_entity be
                    WHERE be.tenant_id=p_tenant AND be.business_id=p_business AND be.entity_id=here.entity_id))))) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: purchase requests are read only inside a live synthetic isolation context' USING ERRCODE='55000';
    END IF;
    IF p_option_site IS NOT NULL THEN
        result:=jsonb_build_object('as_of',stamp,'complete',true,'rows',sites);
    ELSIF p_site IS NULL THEN
        WITH goods AS (
            SELECT i.id,i.name,u.id AS uom_id,u.unit_code,u.precision
              FROM mdm.item i JOIN mdm.unit u ON u.tenant_id=i.tenant_id AND u.id=i.base_uom_id
             WHERE i.tenant_id=p_tenant AND i.kind='GOODS' AND i.state='ACTIVE'
               AND u.synthetic_marker_id=sas.live_synthetic_marker()
             ORDER BY i.name,i.id LIMIT 201 OFFSET p_page::bigint*200
        ), selected_goods AS (
            SELECT * FROM goods ORDER BY name,id LIMIT 200
        )
        SELECT jsonb_build_object('as_of',stamp,'page',p_page,
            'complete',p_page=0 AND NOT more_sites AND (SELECT count(*)<=200 FROM goods),
            'next_page',CASE WHEN more_sites OR (SELECT count(*)>200 FROM goods) THEN p_page::bigint+1 END,
            'rows',sites||coalesce(jsonb_agg(jsonb_build_object('kind','ITEM','item_id',id,
              'item_label',name,'uom_id',uom_id,'unit',unit_code,'precision',precision) ORDER BY name,id),'[]'::jsonb))
          INTO result FROM selected_goods;
    ELSE
        -- Use the stored timestamp at full precision. A foreign or missing
        -- anchor produces the same empty, incomplete continuation.
        IF p_after IS NOT NULL THEN
            SELECT r.requested_at INTO anchor_at FROM pur.purchase_request r
             WHERE r.tenant_id=p_tenant AND r.site_id=p_site AND (owner_read OR r.entity_id=leaf.entity_id)
               AND r.id=p_after AND r.manual_demand_id IS NOT NULL
               AND r.synthetic_marker_id=sas.live_synthetic_marker() AND r.requested_at<=stamp;
        END IF;
        WITH headers AS (
            SELECT r.id,r.state,r.requested_at,r.needed_at,s.name,d.line_count
              FROM pur.purchase_request r
              JOIN org.site s ON s.tenant_id=r.tenant_id AND s.id=r.site_id
              JOIN pur.manual_demand d ON d.tenant_id=r.tenant_id AND d.id=r.manual_demand_id
             WHERE r.tenant_id=p_tenant AND r.site_id=p_site AND (owner_read OR r.entity_id=leaf.entity_id)
               AND s.business_id=leaf.business_id AND r.synthetic_marker_id=sas.live_synthetic_marker()
               AND r.requested_at<=stamp
               -- Match inside the authorized site before limiting. An old replay
               -- must still find its lines after newer requests fill the page.
               AND (p_request IS NULL OR r.id=p_request)
               AND (p_after IS NULL OR r.requested_at<anchor_at OR (r.requested_at=anchor_at AND r.id>p_after))
             ORDER BY r.requested_at DESC,r.id LIMIT 201 OFFSET p_page::bigint*200
        ), selected AS (
            SELECT * FROM headers ORDER BY requested_at DESC,id LIMIT 200
        )
        SELECT jsonb_build_object('as_of',stamp,'page',CASE WHEN p_after IS NULL THEN p_page END,
            'next_page',CASE WHEN p_after IS NULL AND (SELECT count(*)>200 FROM headers) THEN p_page::bigint+1 END,
            'next_after_request_id',CASE WHEN (SELECT count(*)>200 FROM headers) THEN
                (SELECT id FROM selected ORDER BY requested_at DESC,id OFFSET 199 LIMIT 1) END,
            'complete',p_after IS NULL AND p_page=0 AND (SELECT count(*)<=200 FROM headers)
             AND coalesce(bool_and(lines.n=h.line_count),true),'rows',coalesce(jsonb_agg(jsonb_build_object(
                'purchase_request_id',h.id,'state',h.state,'site_id',p_site,'business_id',leaf.business_id,
                'site_label',h.name,'document_label','Request '||to_char(h.requested_at AT TIME ZONE 'UTC','DD Mon YYYY HH24:MI:SS.US'),
                'needed_at',h.needed_at,'lines',lines.items,'complete',lines.n=h.line_count)
                ORDER BY h.requested_at DESC,h.id),'[]'::jsonb))
          INTO result FROM selected h CROSS JOIN LATERAL (
             SELECT count(*) AS n,coalesce(jsonb_agg(jsonb_build_object(
                'line_id',l.id,'line_no',l.line_no,'item_id',l.item_id,'item_label',i.name,
                'uom_id',l.uom_id,'unit',u.unit_code,'quantity',l.qty::text) ORDER BY l.line_no),'[]'::jsonb) AS items
               FROM pur.purchase_request_line l
               JOIN mdm.item i ON i.tenant_id=l.tenant_id AND i.id=l.item_id
               JOIN mdm.unit u ON u.tenant_id=l.tenant_id AND u.id=l.uom_id
              WHERE l.tenant_id=p_tenant AND l.purchase_request_id=h.id
          ) lines;
    END IF;
    PERFORM set_config('c10.aud_tenant',coalesce(old_context,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_purchase_requests(text,uuid,uuid,uuid,uuid,integer,uuid,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_purchase_requests(text,uuid,uuid,uuid,uuid,integer,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_purchase_requests(text,uuid,uuid,uuid,uuid,integer,uuid,uuid,uuid) TO c10_app_writer;
