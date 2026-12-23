import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// 17 h UTC : le soir en France, été comme hiver.
crons.daily(
  "souvenirs anniversaires",
  { hourUTC: 17, minuteUTC: 0 },
  internal.v2.anniversaries.send,
);

crons.daily(
  "envois abandonnes",
  { hourUTC: 3, minuteUTC: 0 },
  internal.v2.medias.purgeOrphans,
);

export default crons;
