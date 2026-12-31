# Campus walking routes

Open **Layout** and select **3D**. Choose **From** and **To** beside **Walking routes** and press **Show route**. You can also select a unit and press **Route here**. In **Controls**, open **Route options and directions** for **Avoid stairs**, **All paths** or **Clear**. Use the level buttons to inspect each part of a route.

Blue shows mapped passages. Dashed brown shows an inferred ground connection or a threshold to check on site. Purple marks a lift or staircase. Arrows indicate the direction of travel. **Avoid stairs** excludes mapped stair flights. It cannot establish that a route is accessible, that a lift is working or that someone may enter a space. The model is illustrative. Do not use it for evacuation.

## Coverage

The [viewer](public/landmark.html) uses the geometry of Landmark 0.9.9, revision 0.19. All 143 IDs in the [venue seed](server/venue-seed.json) matched exactly one model unit at the same block and level. There are 44 additional model units. Repeated names such as Store and Utility have distinct IDs. The wording of B1-03 differs by one space in the original viewer.

Of the 143 registered venues, **110** have a mapped door or open entrance, **21** stop at a labelled approach that needs checking, and **12** have no mapped entrance. The route selectors also include 23 supplementary model destinations and six outdoor or landing destinations. The total is 160 selectable stops. Some internal rooms share a lobby.

| Level | Registered stops | All stops | Reachable from Arrival without stairs |
|---|---:|---:|---:|
| 1 | 33 | 46 | 46 |
| 2 | 27 | 31 | 31 |
| 3 | 27 | 32 | 32 |
| 4 | 29 | 34 | 11 |
| 5 | 9 | 11 | 11 |
| 6 | 6 | 6 | 6 |
| Total | 131 | 160 | 137 |

All 160 stops connect to the arrival concourse when stairs are allowed. Of the 23 exceptions when avoiding stairs, 22 are on the L4 classroom side including the J bridge. The remaining exception is the separate J east stair landing.

## Breaks to check on site

1. **J sports hall.** The covered L4 bridge from the D and E corner reaches the south wall without a modelled door. J4-ISH4 ends on the bridge. The east metal stair has two flights from L1 to L4 with no intermediate access. It ends against the east wall at a different point. The two L4 landings have no confirmed connection. Check both doors and whether entry through J1 is permitted.
2. **Stair 4.** The L4 bridge rail crosses the stair entrance. Stair 4 links L1 to L3 only. Stair 5 remains available at the F end through L4.
3. **Stair 3.** The G metal landing above the L4 stair turn intersects a head height probe. The route stops using this stair at L4. Use the G lift or Stair 6 for L5.
4. **G and C.** A rail crosses the upper G stair entries. The G lift has a solid west wall. No continuous L4 approach to C was verified across that wall or around the stair enclosure. The L5 metal link is open to C. Check the actual lift return and rail gaps.
5. **A and B.** The L2 rain cover cannot carry a route. The connection to K uses the marked eastern threshold. There is no direct upper bridge from the Hall to K. The Hall route also avoids the rectangular floor opening.
6. **K core.** The arrival stair joins L1 to L3 only. The lift and stair lobbies have a through corridor at L2. Routes never use the upper teaching spaces as a shortcut.
7. **Grounds.** Check the open approaches around the sports hall, Hall frontage, skywell, arrival concourse, garden, playground and sports grounds. The playground path detours around a low tree crown. Check whether the garden corridor on L3 meets the D side flush. The model has a seam of one drawing unit there.

## Destinations needing confirmation

| IDs | Where the route stops |
|---|---|
| J4-ISH4 | Bridge landing as described above |
| B1-01B, D1-06B | Corridor before the lockers |
| C1-18B | South of the office passage wall |
| K1-02 | Student Care frontage where glazing overlaps the opening |
| K2-01 | Corridor outside LAN Room 5. LAN5 appears once in both sources. The model places its north door at drawing coordinates (1220.5, 800), but the seed still calls for a site check. |
| K3-04A, K3-03B, K3-03A | Nearest end lobby. Check movable partitions. |
| K4-03A, K4-02B, K4-02A, K4-01B | Nearest end lobby. Check movable partitions. |
| K5-05A, K5-04B, K5-04A, K5-03 | Nearest end lobby. Check movable partitions. |
| K6-03A, K6-02B, K6-02A, K6-01B | Nearest end lobby. Check movable partitions. |

The following registered units have **no independent walking entrance** established from the model. Verify their public entrance or the adjoining room that provides access. They remain searchable in the viewer.

| Block | IDs |
|---|---|
| A | A1-24, A1-24A, A1-24B, A1-25, A1-28, A1-29 |
| B | B1-01A, B1-05A, B2-05A, B2-05B |
| D | D1-06A |
| E | E2-12B |

The viewer also omits separate routes to the eight canteen stalls, three canteen service rooms, four internal sports hall service rooms and six unlocated K accessible toilets. Room lookup remains available.

## Implementation and verification

[Campus paths](public/campus-paths.js) uses 7.45 drawing units per metre and 3.6 m per storey. It connects explicit corridor spans, actual door openings and staircase metadata from [the model](public/campus-model.js). Each door is a separate terminal so a trip can choose the nearer door without crossing a classroom. Dijkstra search adds a small cost to lift changes and inferred links. The overlay projects route points through the viewer camera, leaving the model, plan data and venue seed untouched.

There are 620 connected graph nodes and 658 undirected edges. The edges comprise 391 passage segments, 184 doorway links, 39 inferred links, 30 staircase connections across 12 staircases and 14 connections across three lifts.

Run `TZ=Asia/Singapore npx playwright test tests/campus-paths.spec.js` from `v2`. The [browser tests](tests/campus-paths.spec.js) compare the seed with the model, check routes in both directions from Arrival, exercise desktop and phone controls and sample collisions against the rendered mesh triangles. The collision check follows 876 straight segments at the centre and 0.25 m to either side. It samples six heights between 0.53 m and 1.95 m above nominal storey or stair elevations. Lift trips are logical links and excluded from the mesh probes. This sample does not measure continuous headroom, gradients, surface condition or statutory clearances.

A separate local sweep checked all 25,600 ordered stop pairs including identical stops. All ordinary trips returned a continuous path or shared stop. No trip used a room door as an intermediate shortcut. With stairs excluded, 19,254 pairs returned a route or shared stop and 6,346 returned no route. Recheck the counts if geometry or entrances change.
