# 25 likely viva questions

**1. What problem does the project solve?**
During a release, old and new parts run together. Teams test only the pure old and the pure new version. The tool tests the mix.

**2. What is a combination, and what is a release state?**
A combination is one frontend version, one backend version and one database stage. A release state is everything that is live at one moment. It can contain several combinations.

**3. When is a state safe?**
When every live combination passes all scenarios, and data written through one live backend is read correctly through the other live backend.

**4. When is a release order safe?**
When every state along it is safe, including the first and the last.

**5. How many combinations are there?**
Two frontends × two backends × (number of migrations + 1). With 3 migrations: 16.

**6. Why does the old frontend stay live after the new one is served?**
Because browsers keep old tabs open. The server cannot take a page back. It counts as live until the team retires it, for example by forcing a reload.

**7. What is the stale-tab test, and why is a normal test not enough?**
The page is loaded before the release and submitted after it. Some data in the page, such as codes in a list, is then out of date. A freshly loaded old page would get the new codes and pass.

**8. Which search algorithm do you use?**
A lazy path search on the graph of release states. It assumes that untested checks are fine, picks the cheapest order, and tests the check on it whose failure would rule out the most orders. It repeats this until an order is fully tested or no order is left.

**9. Every complete order has the same length. So what does "shortest" mean here?**
The length is always migrations + 4, so any complete order is a shortest one. The real saving is in the number of checks. My first version used A\*. It tested every combination of one release that has no safe order, so I replaced it.

**10. How do you prove that no safe order exists?**
The search lists the states that the release could reach even if everything untested worked. Every step out of this set leads to a failed check, and the goal is not in the set. So the goal cannot be reached with the allowed steps.

**11. What does this proof depend on?**
On the scenarios and the allowed steps. It is a proof about the tested model, not about everything the app can do.

**12. How do you know that the search is correct?**
Unit tests compare it with two other methods on 400 random graphs: a breadth-first search and trying every order. Exhaustive mode also checks it on real runs.

**13. How does the tool avoid testing everything?**
It first tests the planned order. Then it tests a combination only when the best remaining order needs it, starts with the most decisive one, and never tests anything twice.

**14. How do you catch silent data loss?**
Each scenario also checks the saved row and what a fresh page shows. A successful answer from the server is not enough.

**15. How is the one-line cause found without AI?**
By fixed rules on the evidence: database error code, status code, page crash, and comparison with the answers this page normally gets. If no rule fits, it says "cause unknown".

**16. Which fixes can the tool write?**
Two: a column rename becomes add, copy, sync by trigger, drop later; a renamed API field gets an adapter that accepts both names. For other problems it gives advice.

**17. What does "verified" mean?**
The fix was put into a copy of the project, and a full rehearsal of that copy passed. It does not mean that the fix is perfect for production.

**18. What is the rollback limit?**
The first step after which going back to the old version is unsafe, for example after dropping a column. Migrations are not undone in a rollback.

**19. How do you handle flaky tests?**
Each failure is run twice more. If any run passes, it is called "flaky", not "broken". Flaky checks do not make a release unsafe, but the report shows a warning.

**20. How do you make sure that nothing is left running?**
Normal clean-up, signal handlers, and a watchdog process. The watchdog notices when the tool dies, even by `kill -9`, and removes the rest. Tests check this.

**21. Why a private PostgreSQL server?**
It protects the databases of the user, gives access to the server log, and can be deleted as a whole.

**22. Why is each scenario run on its own database?**
So that one scenario cannot influence another, and a failure can be replayed exactly. Template databases make this fast.

**23. How was the benchmark made fair?**
The answers were written before the first run and are read only by the scorer. A bug counts as caught only if the tool names the check that the planted bug breaks. Six safe releases measure false alarms.

**24. What is the biggest weakness of the evaluation?**
I planted the 18 bugs myself, in a small app that I also wrote. I rehearsed only one real release, and I chose it because it looked risky. No other person has tested the tool with users yet.

**25. What did your tool miss, and what did you do about it?**
Users of the real release reported a deadlock, very slow migrations and a problem with an extra view. Version 1.0.0 found none of these, because it only looked before and after a migration. I wrote a change request, committed the expected result, and added a migration check. It now proves the deadlock and warns about the long lock. The view is only found if the real schema is used.
