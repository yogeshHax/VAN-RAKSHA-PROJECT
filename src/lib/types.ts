import type { ObservationClass } from "./taxonomy";

export type Environment = "FOREST" | "URBAN";

export interface CaseRow {
  id: string;
  case_ref: string;
  zone_id: string;
  zone_name: string | null;
  district: string | null;
  environment: Environment;
  geometry: string | null;
  centroid_lon: number;
  centroid_lat: number;
  detection_date: string;
  last_observation_date: string | null;
  affected_area_ha: number | null;
  ndvi_before: number | null;
  ndvi_after: number | null;
  delta_ndvi: number | null;
  observation_class: ObservationClass;
  evidence_score: number | null;
  model_version: string | null;
  uncertainty: number | null;
  data_quality: string;
  evidence_availability: string;
  possible_causes: string | null;
  authorisation_status: string;
  review_status: string;
  case_status: string;
  data_provenance: string;
  created_at: string;
  updated_at: string;
}

export interface EvidenceRow {
  id: string;
  case_id: string;
  kind: string;
  summary: string;
  source: string | null;
  observed_at: string | null;
  direction: string;
  weight: number | null;
  data_provenance: string;
  created_at: string;
}

export interface ZoneRow {
  id: string;
  code: string;
  name: string;
  district: string | null;
  environment: Environment;
  zone_type: string;
  centroid_lon: number;
  centroid_lat: number;
  area_ha: number | null;
  description: string | null;
  analysis_unit: string;
  imagery_resolution_note: string | null;
  data_provenance: string;
  source: string | null;
  licence: string | null;
}

export interface ObservationRow {
  id: string;
  zone_id: string;
  source: string;
  sensor: string | null;
  scene_id: string | null;
  acquired_at: string;
  processed_at: string | null;
  resolution_m: number | null;
  cloud_pct: number | null;
  quality_note: string | null;
  preview_ref: string | null;
  data_provenance: string;
}

export interface MeasurementRow {
  index_name: "NDVI" | "NDMI" | "NBR";
  mean_value: number | null;
  median_value: number | null;
  p10: number | null;
  p90: number | null;
  baseline_mean: number | null;
  anomaly: number | null;
  valid_pixels: number | null;
  total_pixels: number | null;
  observed_at: string;
  data_provenance: string;
}

export interface AuthorisationRow {
  id: string;
  permission_ref: string;
  issuing_authority: string;
  site_name: string | null;
  district: string | null;
  area_ha: number | null;
  tree_count: number | null;
  permission_date: string | null;
  valid_from: string | null;
  valid_to: string | null;
  permitted_activity: string | null;
  conditions: string | null;
  verification_source: string | null;
  record_status: string;
  data_provenance: string;
  verified_by: string | null;
  verified_at: string | null;
}

export interface OrganisationRow {
  id: string;
  name: string;
  type: string;
  website: string | null;
  public_contact: string | null;
  location: string | null;
  coverage: string | null;
  focus: string | null;
  participation_status: string;
  referral_consent: number;
  last_verified_at: string | null;
  source_note: string | null;
  data_provenance: string;
}
