import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("collect finds", { hours: 1 }, internal.settings.claimDue, {});
crons.interval("research briefs", { hours: 1 }, internal.research.claimDue, {});
crons.interval("learn interests", { hours: 6 }, internal.learning.claimDue, {});
crons.interval("adjacent discovery", { hours: 24 }, internal.learning.claimAdjacentDue, {});
crons.interval("sync x bookmarks", { hours: 4 }, internal.xBookmarks.claimDue, {});
crons.interval("weekly magazine", { hours: 1 }, internal.magazine.claimFridayDue, {});
crons.interval("index search content", { minutes: 1 }, internal.searchIndex.claimDue, {});

export default crons;
