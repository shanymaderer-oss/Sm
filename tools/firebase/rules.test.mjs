// Security rules tests: run with `npm run test:rules` (needs the Firestore emulator, which GitHub Actions downloads).
import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs, serverTimestamp, arrayUnion, arrayRemove, deleteField, writeBatch, increment, orderBy, limit } from "firebase/firestore";

let env;
before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-masa", firestore: { rules: readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8") } });
});
after(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const db = uid => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
const ownerDb = (email = "sivanmad7@gmail.com", verified = true) => env.authenticatedContext("owner1", { email, email_verified: verified }).firestore();
const trip = (owner, extra = {}) => ({ owner, members: [owner], names: { [owner]: "Owner" }, data: "{}", fam: {}, updatedAt: serverTimestamp(), v: 1, ...extra });
async function seedTrip(id = "T1", owner = "alice", members = [owner]) {
  await env.withSecurityRulesDisabled(async c => {
    await setDoc(doc(c.firestore(), "trips", id), { owner, members, names: Object.fromEntries(members.map(m => [m, m])), data: "{}", fam: {}, updatedAt: new Date(), v: 1 });
  });
}
async function seedInvite(code, tripId = "T1", owner = "alice") {
  await env.withSecurityRulesDisabled(async c => { await setDoc(doc(c.firestore(), "invites", code), { tripId, owner, createdAt: new Date() }); });
}
const CODE = "abcdefghijklmnopqrstuvwx";

// ---------- profiles ----------
test("a profile is private to its owner", async () => {
  await assertSucceeds(setDoc(doc(db("alice"), "users", "alice"), { name: "Alice", updatedAt: serverTimestamp() }));
  await assertSucceeds(getDoc(doc(db("alice"), "users", "alice")));
  await assertFails(getDoc(doc(db("bob"), "users", "alice")));
  await assertFails(setDoc(doc(db("bob"), "users", "alice"), { name: "Hacked", updatedAt: serverTimestamp() }));
  await assertFails(getDoc(doc(db(null), "users", "alice")));
});
test("a profile keeps its shape", async () => {
  await assertFails(setDoc(doc(db("alice"), "users", "alice"), { name: "Alice", admin: true, updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(db("alice"), "users", "alice"), { name: "x".repeat(81), updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(db("alice"), "users", "alice"), { name: "Alice", prefs: "x".repeat(4001), updatedAt: serverTimestamp() }));
});
test("nobody can list profiles", async () => {
  await assertFails(getDocs(collection(db("alice"), "users")));
});

// ---------- trips ----------
test("create a trip only as its owner and only member", async () => {
  await assertSucceeds(setDoc(doc(db("alice"), "trips", "T1"), trip("alice")));
  await assertFails(setDoc(doc(db("alice"), "trips", "T2"), trip("bob")));
  await assertFails(setDoc(doc(db("alice"), "trips", "T3"), trip("alice", { members: ["alice", "bob"] })));
  await assertFails(setDoc(doc(db("alice"), "trips", "T4"), trip("alice", { secret: 1 })));
  await assertFails(setDoc(doc(db("alice"), "trips", "T5"), trip("alice", { data: "x".repeat(400001) })));
  await assertFails(setDoc(doc(db(null), "trips", "T6"), trip("alice")));
});
test("only members read a trip, and only their own trips can be listed", async () => {
  await seedTrip("T1", "alice", ["alice", "bob"]);
  await seedTrip("T2", "carol");
  await assertSucceeds(getDoc(doc(db("bob"), "trips", "T1")));
  await assertFails(getDoc(doc(db("mallory"), "trips", "T1")));
  await assertSucceeds(getDocs(query(collection(db("bob"), "trips"), where("members", "array-contains", "bob"))));
  await assertFails(getDocs(collection(db("bob"), "trips")));
});
test("members edit the plan and their own notes only", async () => {
  await seedTrip("T1", "alice", ["alice", "bob"]);
  const b = db("bob");
  await assertSucceeds(updateDoc(doc(b, "trips", "T1"), { data: "{\"x\":1}", "fam.bob": "{}", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(b, "trips", "T1"), { "fam.alice": "{}", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(b, "trips", "T1"), { "names.alice": "x", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(b, "trips", "T1"), { owner: "bob", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(b, "trips", "T1"), { members: arrayUnion("mallory"), updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(db("mallory"), "trips", "T1"), { data: "{}", updatedAt: serverTimestamp() }));
});
test("only the owner deletes a trip", async () => {
  await seedTrip("T1", "alice", ["alice", "bob"]);
  await assertFails(deleteDoc(doc(db("bob"), "trips", "T1")));
  await assertSucceeds(deleteDoc(doc(db("alice"), "trips", "T1")));
});

// ---------- invites ----------
test("only the trip owner creates an invite", async () => {
  await seedTrip("T1", "alice", ["alice", "bob"]);
  await assertSucceeds(setDoc(doc(db("alice"), "invites", CODE), { tripId: "T1", owner: "alice", createdAt: serverTimestamp() }));
  await assertFails(setDoc(doc(db("bob"), "invites", CODE + "b"), { tripId: "T1", owner: "bob", createdAt: serverTimestamp() }));
  await assertFails(setDoc(doc(db("alice"), "invites", "short"), { tripId: "T1", owner: "alice", createdAt: serverTimestamp() }));
});
test("an invite can be looked up by its code but not listed", async () => {
  await seedTrip(); await seedInvite(CODE);
  await assertSucceeds(getDoc(doc(db("bob"), "invites", CODE)));
  await assertFails(getDocs(collection(db("bob"), "invites")));
  await assertFails(getDoc(doc(db(null), "invites", CODE)));
});
test("join with a valid invite: add yourself and nothing else", async () => {
  await seedTrip(); await seedInvite(CODE);
  const b = db("bob");
  await assertSucceeds(updateDoc(doc(b, "trips", "T1"), { members: arrayUnion("bob"), "names.bob": "Bob", joinCode: CODE, updatedAt: serverTimestamp() }));
  await assertSucceeds(getDoc(doc(b, "trips", "T1")));
});
test("join fails without a real invite for this trip", async () => {
  await seedTrip("T1"); await seedTrip("T2", "carol"); await seedInvite(CODE, "T2", "carol");
  const m = db("mallory");
  await assertFails(updateDoc(doc(m, "trips", "T1"), { members: arrayUnion("mallory"), "names.mallory": "M", joinCode: "nonexistentcode123456789", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(m, "trips", "T1"), { members: arrayUnion("mallory"), "names.mallory": "M", joinCode: CODE, updatedAt: serverTimestamp() }));
});
test("a joiner cannot add others or change the plan while joining", async () => {
  await seedTrip(); await seedInvite(CODE);
  const b = db("bob");
  await assertFails(updateDoc(doc(b, "trips", "T1"), { members: arrayUnion("bob", "mallory"), "names.bob": "Bob", joinCode: CODE, updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(b, "trips", "T1"), { members: arrayUnion("bob"), "names.bob": "Bob", joinCode: CODE, data: "{\"evil\":1}", updatedAt: serverTimestamp() }));
});

// ---------- leaving and removing ----------
test("a member leaves; the owner cannot leave (deletes instead)", async () => {
  await seedTrip("T1", "alice", ["alice", "bob"]);
  await assertSucceeds(updateDoc(doc(db("bob"), "trips", "T1"), { members: arrayRemove("bob"), "names.bob": deleteField(), updatedAt: serverTimestamp() }));
  await seedTrip("T2", "alice", ["alice", "bob"]);
  await assertFails(updateDoc(doc(db("alice"), "trips", "T2"), { members: arrayRemove("alice"), updatedAt: serverTimestamp() }));
});
test("a member cannot remove someone else", async () => {
  await seedTrip("T1", "alice", ["alice", "bob", "carol"]);
  await assertFails(updateDoc(doc(db("bob"), "trips", "T1"), { members: arrayRemove("carol"), updatedAt: serverTimestamp() }));
});
test("the owner removes a member but never adds one", async () => {
  await seedTrip("T1", "alice", ["alice", "bob"]);
  await assertSucceeds(updateDoc(doc(db("alice"), "trips", "T1"), { members: arrayRemove("bob"), updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(db("alice"), "trips", "T1"), { members: arrayUnion("mallory"), updatedAt: serverTimestamp() }));
});

// ---------- feedback and anonymous counts ----------
test("anyone may send feedback, nobody may read or change it", async () => {
  await assertSucceeds(setDoc(doc(db(null), "feedback", "f1"), { text: "המפה לא נטענה", screen: "plan", city: "rome", at: serverTimestamp() }));
  await assertSucceeds(setDoc(doc(db("alice"), "feedback", "f2"), { text: "תודה!", contact: "a@b.c", at: serverTimestamp() }));
  await assertFails(getDoc(doc(db("alice"), "feedback", "f1")));
  await assertFails(getDocs(collection(db("alice"), "feedback")));
  await assertFails(updateDoc(doc(db(null), "feedback", "f1"), { text: "changed" }));
  await assertFails(deleteDoc(doc(db("alice"), "feedback", "f1")));
  await assertFails(setDoc(doc(db(null), "feedback", "f3"), { text: "x".repeat(1501), at: serverTimestamp() }));
  await assertFails(setDoc(doc(db(null), "feedback", "f4"), { text: "hi there", uid: "alice", at: serverTimestamp() }));
  await assertFails(setDoc(doc(db(null), "feedback", "f5"), { text: "hi there", at: new Date(2020, 1, 1) }));
});
test("counts are anonymous, of known events only, and cannot be read", async () => {
  await assertSucceeds(setDoc(doc(db(null), "events", "e1"), { e: "build", city: "rome", n: 3, at: serverTimestamp() }));
  await assertFails(setDoc(doc(db(null), "events", "e2"), { e: "build", city: "rome", uid: "alice", at: serverTimestamp() }));
  await assertFails(setDoc(doc(db(null), "events", "e3"), { e: "anything", at: serverTimestamp() }));
  await assertFails(setDoc(doc(db(null), "events", "e4"), { e: "build", n: 9999, at: serverTimestamp() }));
  for (const e of ["flights", "prompt_show", "prompt_tap", "prompt_no", "book", "visit"]) await assertSucceeds(setDoc(doc(db(null), "events", "p_" + e), { e, n: 1, at: serverTimestamp() }));
  await assertFails(getDocs(collection(db("alice"), "events")));
});
test("only the site's owner (verified Google email) may read feedback and counts, and delete feedback", async () => {
  await env.withSecurityRulesDisabled(async c => {
    await setDoc(doc(c.firestore(), "feedback", "f1"), { text: "המפה לא נטענה", at: new Date() });
    await setDoc(doc(c.firestore(), "events", "e1"), { e: "build", at: new Date() });
  });
  await assertSucceeds(getDocs(collection(ownerDb(), "feedback")));
  await assertSucceeds(getDocs(query(collection(ownerDb(), "events"), where("at", ">=", new Date(2020, 0, 1)))));
  await assertFails(updateDoc(doc(ownerDb(), "feedback", "f1"), { text: "changed" }));
  await assertFails(getDocs(collection(ownerDb("someone@gmail.com"), "feedback")));
  await assertFails(getDocs(collection(ownerDb("sivanmad7@gmail.com", false), "feedback")));
  await assertFails(deleteDoc(doc(db("alice"), "feedback", "f1")));
  await assertFails(deleteDoc(doc(ownerDb(), "events", "e1")));
  await assertSucceeds(deleteDoc(doc(ownerDb(), "feedback", "f1")));
});
test("feedback sent the way the site sends it (REST commit with a server time) is accepted", async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
  const body = id => JSON.stringify({ writes: [{ update: { name: `projects/demo-masa/databases/(default)/documents/feedback/${id}`, fields: { text: { stringValue: "בדיקה של שליחה" }, screen: { stringValue: "home" } } }, currentDocument: { exists: false }, updateTransforms: [{ fieldPath: "at", setToServerValue: "REQUEST_TIME" }] }] });
  const r = await fetch(`http://${host}/v1/projects/demo-masa/databases/(default)/documents:commit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: body("rest1") });
  const t = await r.text();
  if (!r.ok) throw new Error(`REST feedback refused: ${r.status} ${t.slice(0, 300)}`);
});

// ---------- the community (pub) ----------
const PUB = (owner, extra = {}) => ({ owner, city: "רומא", slug: "rome", days: 3, tags: ["kids"], data: "z" + "a".repeat(40), likes: 0, reports: 0, at: serverTimestamp(), ...extra });
async function seedPub(id = "alice_t1234567", owner = "alice", extra = {}) {
  await env.withSecurityRulesDisabled(async c => { await setDoc(doc(c.firestore(), "pub", id), { ...PUB(owner), at: new Date(), ...extra }); });
}
test("anyone reads the community, even without signing in", async () => {
  await seedPub();
  await assertSucceeds(getDocs(query(collection(db(null), "pub"), orderBy("at", "desc"), limit(40))));
  await assertSucceeds(getDoc(doc(db(null), "pub", "alice_t1234567")));
});
test("share to the community only as yourself, with the right shape", async () => {
  await assertSucceeds(setDoc(doc(db("alice"), "pub", "alice_t1234567"), PUB("alice")));
  await assertFails(setDoc(doc(db(null), "pub", "x_t1234567"), PUB("x")));
  await assertFails(setDoc(doc(db("bob"), "pub", "alice_t7654321"), PUB("bob")));          // the id is not his
  await assertFails(setDoc(doc(db("bob"), "pub", "bob_t7654321"), PUB("alice")));          // as someone else
  await assertFails(setDoc(doc(db("bob"), "pub", "bob_t1"), PUB("bob", { likes: 99 })));  // starts with likes
  await assertFails(setDoc(doc(db("bob"), "pub", "bob_t2"), PUB("bob", { name: "Bob" })));  // no other fields
  await assertFails(setDoc(doc(db("bob"), "pub", "bob_t3"), PUB("bob", { data: "x".repeat(60001) })));
  await assertFails(setDoc(doc(db("bob"), "pub", "bob_t4"), PUB("bob", { days: 30 })));
});
test("only the one who shared it (or the site's owner) removes it; nobody edits it", async () => {
  await seedPub();
  await assertFails(deleteDoc(doc(db("bob"), "pub", "alice_t1234567")));
  await assertFails(updateDoc(doc(db("alice"), "pub", "alice_t1234567"), { city: "פריז" }));
  await assertSucceeds(deleteDoc(doc(ownerDb(), "pub", "alice_t1234567")));
  await seedPub();
  await assertSucceeds(deleteDoc(doc(db("alice"), "pub", "alice_t1234567")));
});
test("a like is one per traveler, and the counter moves only with it", async () => {
  await seedPub();
  const like = (uid, n = 1) => { const d = db(uid), b = writeBatch(d); b.set(doc(d, "pub", "alice_t1234567", "likes", uid), { at: serverTimestamp() }); b.update(doc(d, "pub", "alice_t1234567"), { likes: increment(n) }); return b.commit(); };
  await assertSucceeds(like("bob"));
  await assertFails(like("bob"));                                                           // twice
  await assertFails(like("carol", 5));                                                      // +5
  await assertFails(updateDoc(doc(db("carol"), "pub", "alice_t1234567"), { likes: increment(1) })); // a count without a like
  await assertFails(setDoc(doc(db("carol"), "pub", "alice_t1234567", "likes", "dave"), { at: serverTimestamp() }));
  const unlike = uid => { const d = db(uid), b = writeBatch(d); b.delete(doc(d, "pub", "alice_t1234567", "likes", uid)); b.update(doc(d, "pub", "alice_t1234567"), { likes: increment(-1) }); return b.commit(); };
  await assertFails(unlike("carol"));                                                       // never liked
  await assertSucceeds(unlike("bob"));
  await assertSucceeds(getDoc(doc(db("bob"), "pub", "alice_t1234567", "likes", "bob")));
  await assertFails(getDoc(doc(db("carol"), "pub", "alice_t1234567", "likes", "bob")));
});
test("a report is one per traveler; only the site's owner lists reports", async () => {
  await seedPub();
  const report = uid => { const d = db(uid), b = writeBatch(d); b.set(doc(d, "pub", "alice_t1234567", "reports", uid), { at: serverTimestamp() }); b.update(doc(d, "pub", "alice_t1234567"), { reports: increment(1) }); return b.commit(); };
  await assertSucceeds(report("bob"));
  await assertFails(report("bob"));
  await assertFails(updateDoc(doc(db("bob"), "pub", "alice_t1234567"), { reports: 0 }));
  await assertFails(getDocs(collection(db("bob"), "pub", "alice_t1234567", "reports")));
  await assertSucceeds(getDocs(collection(ownerDb(), "pub", "alice_t1234567", "reports")));
});
