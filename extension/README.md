# Weekly Task Master in Google Calendar (R-2147)

A Chrome extension: a side panel on calendar.google.com with the task bank,
assignments due and the task library. Drag an item onto a time in a day
column and it is booked in Google Calendar (through the planner at
https://weekly-task-master.vercel.app/#panel, same data and Google connection
as the planner tab).

Install: chrome://extensions → Developer mode on → Load unpacked → this folder.
Use: on Google Calendar, click the extension's toolbar button (pin it first).

Parts: background.js (panel only on Google Calendar tabs), panel.html/js
(iframe of #panel + message relay), content.js (drop target: reads the day
from data-datekey and the time from the pointer height in the day column).
