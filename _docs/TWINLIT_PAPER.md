# Twinlit Paper in Clinic and Nurse web (apps/web)

Rationale: workspace ADR-112. Nothing here changes clinical, booking or money behaviour.

## Surfaces
| File | Role |
|---|---|
| `src/brand/cards/*` | Copy of the workspace card kit (`node _brand/scripts/vendor-cards.cjs dashboard apps/web/src/brand/cards`). Do not edit. |
| `src/brand/cards/paper.css` | Shared colour layer, imported as the `paper` cascade layer (above `base`, so it wins over the theme selectors). |
| `src/styles/paper-tokens.css` | Nurse rose, Tajawal for Arabic, readable small coloured text in dark. |
| `src/styles/paper.css` | Radius and shadow for `Card`, `Surface` and hand-written `border bg-card` panels; dashboard tile density. |

The Material theme takes the Paper colours too, but keeps its own radius and buttons.

## Home dashboard
- Tiles and order: `src/features/dashboard/dashboard-registry.ts`. Money and HR tiles need a capability from the role; the API remains the security boundary.
- Saved layout: `GET`/`PUT /api/v1/me/preferences/dashboards/:dashboardId?context=`, table `DashboardLayout` (additive), one row per person. Only ids, sizes and option values are stored.
- Rollback: revert the web commit; the table can stay.
- Nurse edition has no KPI home (field nurses open on Today, agency staff on Dispatch), so it gets the Paper surfaces only.

## Not done
Marketing, sign-in and public token pages keep their own styling beyond the shared colours. No visual comparison against the reference template (its licence is unconfirmed).
