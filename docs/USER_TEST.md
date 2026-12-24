# User test

| | |
|---|---|
| Status | **not carried out yet: 0 participants** |
| Goal | find out whether a student who has never seen the tool can use its results |
| Wanted | 3 to 5 participants who know basic web development and did not work on the project |
| Time | 25 minutes each |

The tables at the end are empty on purpose. Only real answers may be entered.

## 1. Before the session

1. Run `npm run demo` once and start `npm run ui`. Open http://localhost:4300 with **phone-to-mobile**.
2. Have a second window with an editor, and a clock.
3. Say to the participant: "I am testing the tool, not you. Please think aloud. You can stop at any time. I write down what you do, but not your name."
4. Do not explain the tool. Read only this: "A clinic wants to release a new version of its app. This tool has rehearsed the release."

## 2. Tasks

Give one task at a time. Do not help for two minutes. After that, give one hint and note it.

| Task | Say | Solved when the participant |
|---|---|---|
| A | "Can the clinic release the new version as planned?" | says no, and points at the verdict or a red cell |
| B | "A receptionist still has the old page open and saves a patient. What happens, and why?" | opens a failure and names the renamed field in their own words |
| C | "What should the team do instead?" | finds the suggested fix or the safe order |
| D | "Until which step can the team still go back to the old version?" | names the step before the rollback limit |
| E | "Choose case-18. What would you tell the team about its first migration?" (rehearse case-18 beforehand) | says that it locks the table while copying all rows |

## 3. Questions afterwards

Answer from 1 (not at all) to 5 (fully). These are the ten statements of the System Usability Scale (J. Brooke, 1996).

1. I think that I would like to use this system frequently.
2. I found the system unnecessarily complex.
3. I thought the system was easy to use.
4. I think that I would need the support of a technical person to be able to use this system.
5. I found the various functions in this system were well integrated.
6. I thought there was too much inconsistency in this system.
7. I would imagine that most people would learn to use this system very quickly.
8. I found the system very cumbersome to use.
9. I felt very confident using the system.
10. I needed to learn a lot of things before I could get going with this system.

**Score:** for statements 1, 3, 5, 7, 9 take the answer minus 1. For 2, 4, 6, 8, 10 take 5 minus the answer. Add everything and multiply by 2.5. The result is between 0 and 100.

Then ask: "What confused you most?" and "Which one thing would you change?"

## 4. Results

| Participant | A | B | C | D | E | Hints | Score |
|---|---|---|---|---|---|---|---|
| P1 | | | | | | | |
| P2 | | | | | | | |
| P3 | | | | | | | |
| P4 | | | | | | | |
| P5 | | | | | | | |

For A to E write the time in seconds, or "no" if it was not solved.

## 5. What was changed because of it

| Observation (who) | How serious (1 to 3) | Change, or reason for no change | Commit |
|---|---|---|---|
| | | | |

With 3 to 5 people, the score is only a rough hint. The observations matter more than the number.
