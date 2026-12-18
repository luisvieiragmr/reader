import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("research briefs", { hours: 1 }, internal.research.claimDue, {});
crons.interval("learn interests", { hours: 6 }, internal.learning.claimDue, {});
crons.interval("sync x bookmarks", { hours: 4 }, internal.xBookmarks.claimDue, {});

export default crons;
