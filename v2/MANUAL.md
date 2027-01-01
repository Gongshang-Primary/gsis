# GSiS V2 user manual

Anyone can open the [user manual](https://gsis.gsps.edu.sg/v2/manual/), read all ten sections and search all 87 chapters, including Admin instructions. Press / to search by task, screen, keyword or role. Share a direct chapter link or use browser history to return to an earlier topic. Reading a chapter grants no access to school records or module functions.

## Screenshot access

The owner approved all 34 current screenshots for public viewing. Open a chapter without signing in, enlarge a picture to read its markers and toggle the labels to see the original. Signing out leaves the approved pictures available.

**Use a new filename for every replacement.** The Worker and build use the names in [manual-images.mjs](server/manual-images.mjs). Overwriting an approved file would expose its replacement immediately. Review the new content before adding its new name to the approved set. Update the chapter reference and remove the retired name. The build excludes unlisted images from the public index. Direct requests for unlisted pictures require school sign in.

Keep the Worker first setting and no store headers. Search runs within the manual. The route asks web search engines to omit these pages from their indexes.

The school image set contains 33 live crops from 31 December 2026 and a masked owner capture of concurrent editing. The graphics fallback is the actual response from the remote browser. A successful 3D render remains a separate hardware check.

## Build and verify

1. Edit public/manual/school.js or operations.js. Keep topic IDs stable. Wire new chapters and search terms in chapters.js. Keep pictures.js captions and marker coordinates in sync with each crop.
2. Keep source files in private school storage. Only the 34 approved captures belong in the public release. Use the 31 December 2026 lineup capture for `roster-duty.webp`. Check that Add duty period, Review coverage and Daily dates appear in that order. Restore only the reviewed names into public/manual/images before running npm run build. The generated image list is empty on GitHub by design. No staff records, images, generated list, private preview, session material or credentials belong in Git.
3. To recreate the image pack from the approved private HTML, use the packed JSON data element. Decode only the named local image data entries into the private image folder. Review their contents. For a packaged static release, run node scripts/deploy-build.mjs with the images in place, retain the matching public build identifier and recalculate the asset manifest.
4. Run the route, Google session and browser tests. Follow the [public manual checks](RECOVERY-UAT.md#public-manual-and-school-screenshots). Without signing in, compare the installed images with the approved set and check all 34 pictures. Verify that other images stay private.
5. To create the private single file copy run node scripts/build-manual.mjs /absolute/private/location/manual.html from v2. This copy has no authentication and works from a file with networking disabled. Anyone holding the file can read it. Do not host the copy publicly or put it inside the asset directory.

## Release safety

The manual is read only. Rolling back PR 369 to PR 367 restores the school sign in requirement for both chapters and images. A rollback cannot recall copies already downloaded. For a whole Worker rollback, inspect PAL overrides and indexed Roster reports first. A previous reader may need data restored into a compatible form. Preserve the current access lists and all receipts. See [Roster](ROSTER-UI.md) and [Deploy](README.md). No school writer transfer, destructive migration or message campaign is required to release this code.
