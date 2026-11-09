import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("collect finds", { hours: 4 }, internal.collect.run, {});

export default crons;
