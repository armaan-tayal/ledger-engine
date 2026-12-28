import { database, migrate } from "./db";
const db = database();
migrate(db)
  .then(() => console.log("Schema ready"))
  .finally(() => db.end());
