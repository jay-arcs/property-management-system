-- 015: a unit whose lease is approved (Active) but has not started yet shows as Reserved, not Vacant.
-- Before this, v_unit_occupancy only looked at leases covering today, so a lease approved ahead of
-- its move-in date left the unit showing "Vacant" to staff while the tenant already saw an active lease.
-- Run as postgres with -v ON_ERROR_STOP=1 --single-transaction, on property_mgmt and on property_mgmt_test.
-- Only the view is replaced (same columns, same order); no table or data is changed.

CREATE OR REPLACE VIEW v_unit_occupancy AS
SELECT un.unit_id, un.building_id, un.unit_number,
       CASE
         WHEN EXISTS (SELECT 1 FROM leases l WHERE l.unit_id = un.unit_id AND l.status = 'Active'
                      AND CURRENT_DATE BETWEEN l.start_date AND l.end_date) THEN 'Occupied'
         WHEN un.manual_status = 'Under Maintenance' THEN 'Under Maintenance'
         WHEN un.manual_status = 'Reserved' THEN 'Reserved'
         WHEN EXISTS (SELECT 1 FROM leases l WHERE l.unit_id = un.unit_id AND l.status = 'Active'
                      AND l.start_date > CURRENT_DATE) THEN 'Reserved'
         ELSE 'Vacant'
       END AS effective_status
FROM units un WHERE un.archived_at IS NULL;
