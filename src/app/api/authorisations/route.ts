import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { audit } from "@/lib/audit";

/**
 * Manual authorisation-record entry.
 *
 * No permission API is available for Delhi, so records arrive either from a reviewer reading a
 * primary source or from a synthetic fixture. The endpoint refuses entries that do not state
 * where the record came from, and it never infers a match to a case automatically.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

  const permissionRef = body.permissionRef?.toString().trim();
  const issuingAuthority = body.issuingAuthority?.toString().trim();
  const verificationSource = body.verificationSource?.toString().trim();
  const enteredBy = body.enteredBy?.toString().trim();
  const permittedActivity = body.permittedActivity?.toString().trim();

  if (!permissionRef) return NextResponse.json({ error: "Permission reference is required" }, { status: 400 });
  if (!issuingAuthority) return NextResponse.json({ error: "Issuing authority is required" }, { status: 400 });
  if (!verificationSource || verificationSource.length < 6)
    return NextResponse.json({ error: "State exactly where the record was read (min 6 characters)" }, { status: 400 });
  if (!enteredBy) return NextResponse.json({ error: "Who entered this record?" }, { status: 400 });
  if (!permittedActivity) return NextResponse.json({ error: "Permitted activity is required" }, { status: 400 });

  const db = getDb();
  const id = `auth-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const recordStatus = body.verifiedPrimarySource ? "VERIFIED_PRIMARY_SOURCE" : "REVIEWER_ENTERED";

  db.prepare(
    `INSERT INTO authorisation_records
     (id, permission_ref, issuing_authority, site_name, district, geometry, centroid_lon, centroid_lat, area_ha,
      tree_count, permission_date, valid_from, valid_to, permitted_activity, conditions, verification_source,
      record_status, data_provenance, verified_by, verified_at, created_at)
     VALUES (?,?,?,?,?,NULL,NULL,NULL,?,?,?,?,?,?,?,?,?,'REAL_OBSERVATION',?,?,?)`
  ).run(
    id,
    permissionRef,
    issuingAuthority,
    body.siteName ?? null,
    body.district ?? null,
    body.areaHa ? Number(body.areaHa) : null,
    body.treeCount ? Number(body.treeCount) : null,
    body.permissionDate || null,
    body.validFrom || null,
    body.validTo || null,
    permittedActivity,
    body.conditions ?? null,
    verificationSource,
    recordStatus,
    enteredBy,
    recordStatus === "VERIFIED_PRIMARY_SOURCE" ? now : null,
    now
  );

  audit(enteredBy, "AUTHORISATION_RECORD_ENTERED", "authorisation", id, {
    permissionRef,
    recordStatus,
    verificationSource,
  });

  return NextResponse.json({ ok: true, id, recordStatus });
}
