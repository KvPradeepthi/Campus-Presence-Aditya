# Faculty data — sources, method and discrepancies

## Sources (public, official)
| Source | What | Records |
|---|---|---|
| `https://aec.edu.in/api/data/staff` | Department faculty lists (name, designation, department, qualifications, photo) | 434 records, 14 departments |
| `https://www.adityauniversity.in/about-us/leadership` | University leadership (Chancellor's office, VC, PVCs, Registrar, Deans) | 28 records |

Imported with `npm run import:faculty` (admin session, RLS-enforced). Each profile keeps a `faculty_profile_sources` row with the source URL and retrieval time. Result in the current database: **455 real profiles, 28 senior officials** (+5 clearly-labelled fictional demo profiles).

## De-duplication
People appearing in both sources are merged only when the identity is verified (same person, same photo/department context):

| Leadership entry | Merged with department record |
|---|---|
| Dr. M V Rajesh | `aec:514` |
| Dr. S Rama Sree | `aec:212` |
| Dr. M Sreenivasa Reddy | `aec:1` |

Everything else stays separate rather than risking a wrong merge.

## Mandatory officials (each appears exactly once, verified by `npm run test:db`)
Dr. M Sreenivasa Reddy (Dy. Pro-Chancellor) · Dr. M.B. Srinivas (Vice Chancellor) · Dr. S Rama Sree (Pro Vice-Chancellor, Academics) · Dr. A Ramesh (Pro Vice-Chancellor, Engg. & Sciences) · Dr. G Suresh (Registrar) · Dr. M V Rajesh (Associate Dean – School of Computing).
All start as **Unconfirmed** — no status is ever invented.

## Discrepancies found between official sources
| Person | Department page | Leadership page | Shown as |
|---|---|---|---|
| S Rama Sree | Professor & Dean – Academics | Pro Vice-Chancellor (Academics) | Leadership title primary, department title secondary |
| M Sreenivasa Reddy | Professor & Principal | Dy. Pro-Chancellor | Leadership title primary |
| M V Rajesh | Professor | Associate Dean – School of Computing | Leadership title primary |
| G Suresh (Registrar) vs "Dr. G. Suresh" (ECE) | ECE faculty | Registrar | **Kept separate** — identity not confirmed from public data |

Several Deans listed on the leadership page have similarly-named department records; these were not merged for the same reason. An administrator can correct any profile in **Admin → Faculty data** (changes are audited).
