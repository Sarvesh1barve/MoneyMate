# Trip planning and tickets

Open **Trips → choose your trip → Planning → Add plan or note**.

Choose an activity, travel/tickets, hotel/stay, important contact, or note. Add a title and optional notes. Schedule items with local dates and times; use an arrival/end date for overnight journeys. Plans are ordered by starting date and time, with undated notes and contacts last. Filter by type or search titles, notes, booking references and contacts. Set Planned, Booked, Done or Cancelled explicitly; this does not create expenses or make reservations.

For trains, save the train number/name, stations, coach/seat, PNR and booking link. For hotels, use the hotel name as the title, add its address and reception contact. For a cab driver, add an important contact with a name and phone number; tap the number to open the phone dialer. All information is entered by members; MoneyMate does not fetch train status or make bookings.

Saved places offer **Open Google Maps** and **Directions**. Enter a place name with its city, a full address, or latitude/longitude. Travel plans can supply both departure and arrival locations. These use [Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started), which do not require an API key; they open the Maps app or website. No map is embedded and no location is sent to Google until the user opens a map link.

After saving a plan, select **Ticket files**, choose a PDF/PNG/JPEG, and select **Upload ticket**. Current members can download and remove files. Limits: 5 MiB per file, 10 files per plan, 50 MiB per trip. Unsupported formats, including HEIC, need conversion before upload. Upload, refreshing the server list and deleting shared files require a connection to the laptop backend. A failed upload retains the selected file for retry while the panel remains open. After leaving/reloading, select the file again. To keep a ticket inside the app for travel, select **Save offline** while connected and wait for **Saved offline**. Then use **Open offline** to view PDFs (with page controls and zoom) or images without internet, including while the laptop is off. Each device/browser or installed app must save its own copies; files are not automatically downloaded for every member.

Notes and other plan fields do work offline through the existing per-user cache and outbox. Conflicting edits remain in conflict review. Deleting a plan removes its tickets on the next successful sync. All registered members of that trip can view/edit the plan and tickets; named people without account access cannot open them. Avoid storing identity documents or unnecessary sensitive information in shared plans. Previously downloaded files cannot be removed from another person's device by revoking access.

Files are stored in the laptop PostgreSQL database and included in normal `pg_dump` backups. No files or private plans are published to GitHub Pages. Downloads require bearer authorization and are delivered as attachments, with type/size/signature validation. There is no antivirus scanning or client-side encryption claim. Protect backups and the laptop as described in the README.


## Before travelling

1. Open the installed app while online so its shell and PDF viewer assets are cached.
2. In Planning → Ticket files, select **Save offline** for each ticket you need. Wait until each says **Saved offline**.
3. Switch to airplane mode, reopen the app and use **Open offline** to check your tickets. PDFs use an in-app renderer with page/zoom controls; PNG/JPEG images open in the same viewer. Password-protected or damaged PDFs may need the **Download saved copy** fallback and a separate reader.
4. Stay signed in to retain this device's cached workspace. Offline viewing does not require a currently valid online session. Do not sign out before your journey: logout clears the cached workspace and saved ticket bytes.

**Remove offline copy** frees space only on this device; the shared server file remains. Cached files are isolated by account, capped at 100 MiB per account, and are not encrypted by MoneyMate. Use a trusted device. Browser storage may be cleared or evicted, especially when space is low; the app requests persistent storage where supported but cannot guarantee it. Keep an external backup of essential tickets.

Sync refreshes file metadata and removes offline copies of deleted files/plans and inaccessible trips. An offline device cannot discover revocation until it reconnects and syncs. Downloaded/exported copies outside MoneyMate cannot be remotely erased. PDFs, viewer code, fonts and worker files are served from MoneyMate itself; no external PDF-viewing service receives the ticket.
