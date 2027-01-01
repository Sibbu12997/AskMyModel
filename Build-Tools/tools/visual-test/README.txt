Ask My Model visual: tests and pictures
======================================
The REAL code of both visuals (Visual\Source and Source-Address) in Edge without a window, with a made-up Power BI and
a made-up server. Nothing leaves this PC and no real server is used.

  node capture.js        the service's real answers on made-up data -> answers.json (only when answers changed)
  node build.js          both visuals for the test page
  node tests.js v124     the tests (v124 = address built in, v125 = address typed); 0 failed is what you want
  node tests.js v125
  node shots.js [part]   a picture of every state, in shots\

New state or fault: add a scene in scenes.js and a test in tests.js. h.js holds the made-up server.
