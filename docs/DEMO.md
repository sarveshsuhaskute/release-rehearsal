# Demo script (5 minutes)

**Before you start:** run `npm install` and `npm run setup`. Rehearse the example once (`npm run demo`), so that a finished result is ready if the computer is slow. Then start the dashboard with `npm run ui` and open http://localhost:4300. Close other heavy programs. Zoom the browser to about 125 % for the projector.

## 0:00 The problem (45 seconds)

Say: "A clinic renames `phone` to `mobile`. The old version passes all tests. The new version passes all tests. During the release, a receptionist still has the old page open and presses Submit. It fails. Nobody tested this, because it is neither the old version nor the new version."

## 0:45 Start a rehearsal (45 seconds)

1. Choose the project **phone-to-mobile**. Point at the warning: the tool runs the code in these folders.
2. Press **Run rehearsal**. Point at the grid while it fills.

Say: "Each cell is a real run: a real browser, a real server and a clean PostgreSQL database."

The run takes about half a minute on a quiet computer. While it runs, explain the rows: page version, backend version, and data that crosses between the backends.

## 1:30 The result (60 seconds)

1. Point at the corners of the grid: old + old before migrations passes, new + new after the migration passes. "This is what normal testing sees."
2. Point at the red cells. "This is what normal testing misses."
3. Point at **No safe order exists**: every possible order runs into a failure, and the page lists the steps where it happens.

## 2:30 The evidence (60 seconds)

1. Open the red cell **old page + new backend, stage 1**.
2. Read the one-line cause aloud: the new backend rejects the request of the old page.
3. Show the screenshot, the request with `phone`, and the response that asks for `mobile`.
4. Press **Replay**. "The failure is repeatable, not a coincidence."

## 3:30 The fix (60 seconds)

1. Go back and press **Compare before and after**.
2. "Before" is unsafe. "After the fix" is safe in every step.
3. Open the changed files: the migration that adds the new column with a trigger, and the small adapter that accepts both names. "The original project was not changed. The label *Verified* only appears because the copy was rehearsed again."
4. Point at the **rollback limit**: after the old column is dropped, there is no way back.

## 4:30 A real release and the benchmark (30 seconds)

If there is time, run `npx rehearse migrations real-world/umami/rehearsal.yaml` beforehand and show the deadlock that real users of Umami had.

Show `benchmark/results/detection.svg` and `combinations.svg`. Say the numbers, and say this too: "I planted these bugs myself, so real projects may give different results."

## If something goes wrong

| Problem | What to do |
|---|---|
| Port 4300 is in use | `npx rehearse ui --port 4400` |
| The run is slow | show the terminal output of the `npm run demo` that you ran before |
| The browser is missing | `npm run setup` |
