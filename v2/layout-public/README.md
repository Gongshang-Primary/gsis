# Public campus viewer

The [3D Campus tab](https://layout.gsps.edu.sg/?view=campus) loads the viewer from the Cloudflare Worker `gsps-layout-campus` on `layout.gsps.edu.sg/landmark*`. The original Pages project still serves the shell, 2D map, TG allocation and API. Removing the route restores the previous Pages viewer.

Run `node layout-public/build.mjs > /tmp/map.mjs` from v2. Upload the result as a single ES module with compatibility date 2026-06-01 and no bindings. Only the viewer HTML, four campus scripts and the Layout bridge are packaged. Rebuild when those files change. Keep the whole Deploy asset folder private.

Check the tab signed out. Confirm the model renders 187 units and can route between A2-01 and E4-12. Check that selecting a room updates the parent Layout page once the published snapshot has loaded. The [standalone map](https://layout.gsps.edu.sg/landmark) also works independently of the snapshot. Route limitations are documented in [Campus walking routes](../CAMPUS_PATHS.md).
