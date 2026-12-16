import { expect, test } from "vitest";
import { DatabaseSync } from "node:sqlite";
import initial from "../migrations/0001_init.sql?raw";
import upgrade from "../migrations/0002_versions.sql?raw";
import { statements } from "../src/worker/db/schema";

test.each([true, false])("migration replay and rollback, legacy=%s", (legacy) => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(initial);
    if (legacy)
      db.exec(`
      INSERT INTO sites VALUES ('demo','a','dist/','device','pc',3,12,1,2,NULL,1,1),
        ('report','b','','device','pc',1,4,1,2,12345,0,0);
      INSERT INTO garbage(slug,version,due_at) VALUES('demo','failed',123);
    `);
    const snapshot = () =>
      ["sites", "garbage", "settings"].map((name) => db.prepare("SELECT * FROM " + name).all());
    const before = snapshot();
    const migrate = () => statements(upgrade).forEach((sql) => db.exec(sql));
    migrate();
    const view = () => db.prepare("SELECT * FROM profiles JOIN versions USING(site_id) ORDER BY slug").all();
    const rows = view();
    expect(rows).toHaveLength(legacy ? 2 : 0);
    if (legacy)
      expect(rows[0]).toMatchObject({ slug: "demo", version: "a", root: "dist/", bytes: 12, retain: null });
    migrate();
    expect(view()).toEqual(rows);
    expect(snapshot()).toEqual(before);
    db.exec(
      "DROP TABLE attempts; DROP TABLE visits; DROP TABLE uploads; DROP TABLE versions; DROP TABLE profiles; DROP TABLE policies;",
    );
    expect(snapshot()).toEqual(before);
    migrate();
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally {
    db.close();
  }
});
