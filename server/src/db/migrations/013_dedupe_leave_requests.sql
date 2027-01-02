-- =============================================================================
-- Module 03 Fix — Remove accidental duplicate PENDING_ADMIN leave requests
-- caused by pre-transaction audit table error on initial deploy (keeps earliest)
-- =============================================================================

DELETE lr1 FROM leave_requests lr1
INNER JOIN leave_requests lr2
  ON lr1.user_id = lr2.user_id
 AND lr1.entity_id = lr2.entity_id
 AND lr1.leave_type = lr2.leave_type
 AND lr1.start_date = lr2.start_date
 AND lr1.end_date = lr2.end_date
 AND lr1.status = 'PENDING_ADMIN'
 AND lr2.status = 'PENDING_ADMIN'
 AND lr1.id > lr2.id;
