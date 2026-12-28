---------------- MODULE DeFiBounceAccounting ----------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANT QueryIds
VARIABLES pending, credited, returnedUnits
vars == <<pending, credited, returnedUnits>>

Init ==
  /\ pending = {}
  /\ credited = {}
  /\ returnedUnits = 0

StartBuyback(id) ==
  /\ id \in QueryIds
  /\ id \notin (pending \cup credited)
  /\ pending' = pending \cup {id}
  /\ UNCHANGED <<credited, returnedUnits>>

ConfirmSuccess(id) ==
  /\ id \in pending
  /\ pending' = pending \ {id}
  /\ UNCHANGED <<credited, returnedUnits>>

ReceiveBounce(id) ==
  /\ id \in pending
  /\ pending' = pending \ {id}
  /\ credited' = credited \cup {id}
  /\ returnedUnits' = returnedUnits + 1

IgnoreDuplicateBounce(id) ==
  /\ id \in credited
  /\ UNCHANGED vars

Next ==
  \E id \in QueryIds:
    StartBuyback(id) \/ ConfirmSuccess(id) \/ ReceiveBounce(id) \/ IgnoreDuplicateBounce(id)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ pending \subseteq QueryIds
  /\ credited \subseteq QueryIds
  /\ returnedUnits \in Nat

NoPendingCreditOverlap == pending \cap credited = {}
NoDoubleCredit == returnedUnits = Cardinality(credited)
NonnegativeReturnedValue == returnedUnits \in Nat
============================================================