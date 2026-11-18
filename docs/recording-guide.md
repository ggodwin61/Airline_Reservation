# Recording and submission guide

The course does not require public application hosting, commercial payment processing, connecting itineraries, hotel/car bookings or old SQLite migration. The final application runs locally with Node.js and MySQL. Keep the submitted Definition and Analysis unchanged.

## Prepare the demonstration

1. Start MySQL and run npm start from this project. Open http://localhost:3001. The current server has been started during final preparation; if it is already running, use it rather than launching a second copy on the same port.
2. Use fictional data. Register a customer with a private password. For administrator access, register a separate local account and run npm run admin:promote -- its-email@example.com, then log in. There are no public default passwords.
3. Choose a future flight. If necessary, run npm run schedule:extend -- 2026-12-31, or use Admin → Aircraft templates → Create demo flight and try seats. The quick demo creates a departure tomorrow.
4. Before recording, run npm run test:beta in your normal Terminal. MYSQL_TEST_URL must refer to the dedicated test account. The final suite has 110 tests including the new SQL seed check; require zero failures and zero skips. Save the output in docs/evidence/final-mysql-tests.txt. The coding sandbox cannot independently run these MySQL checks.
5. Keep .env, passwords and recovery codes off screen. Use a fresh terminal view containing only commands safe to show.

## Presentation sequence from the assignment

1. Introduce yourself and Northstar Air.
2. Explain the problem, scope and measurable success criteria using the submitted Problem Definition.
3. Explain the ER diagram, normalization, tables and keys. Identify the Analysis as the original design and explain final refinements with schema.sql and the additive schemas. Actual money values are integer cents; seat_allocations stores only active claims and booking_passengers retains historical assignments.
4. Show Solution Synthesis, the page inventory and traceability, then the web navigation. EJS templates render the required HTML interfaces through Express.
5. Show alpha/beta/production history and the change log. Explain the three final refinements: printable receipts, standalone SQL demo data, and repeatable clean packaging. The existing production tag predates these changes; use the final completion commit when discussing current source.
6. Demonstrate customer search → two passengers → distinct seats → simulated payment → reference/total → print preview → Account retrieval → cancellation → released seats. Verify the original confirmation retains historical seats and simulated refund status.
7. Demonstrate an administrator operation with fictional records, such as creating an airport or editing a future departure fare. Show role separation and preserved history. Avoid deleting real project records for the video.
8. Present the recorded automated results, actual feedback from all three submitted evaluations, responses, and limitations. Do not invent category ratings, timings or follow-up tests absent from those evaluations.
9. Explain what you learned about analysis, MySQL design, transactions, programming, debugging, testing and communication. Briefly show the GitHub repository and mention the resume project entry.

Use the existing YouTube_Presentation_Script.docx as speaking notes, with this guide and CHANGELOG.md as the latest source for completion status. A live walkthrough supplies final running demonstration evidence. The iPhone client is optional extra functionality; the required web application should receive the main demonstration time.

## After recording

- Upload to YouTube as public or unlisted and verify the instructor can open it.
- Replace TO ADD AFTER RECORDING in Links.txt with the actual YouTube URL. Include both GitHub and YouTube URLs in the separate resume and submission message.
- Run npm run submission:package again. Submit dist/Northstar-Air-Submission.zip and the updated resume separately by November 29, 2026.
- Publish the reviewed final completion commit to the existing repository. Preserve historical tags; do not silently move the existing production tag. A dated completion tag can identify the final package without rewriting history.

## Final limitations

One flight and one to six travelers per booking, UTC schedules, simulated payments, operator-assisted password recovery, one app instance for in-memory rate limits, and unpaginated entity lists. Public hosting and SQLite migration are not submission blockers. Full backup/restore rehearsal is an operational improvement, not an extra requirement stated in the final assignment.
