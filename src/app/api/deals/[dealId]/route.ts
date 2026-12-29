import { prisma } from "@/server/db";
import { createDealItemHandlers } from "@/server/deals/http";
import { createDealCapacityService, createPrismaDealCapacityStore } from "@/server/deals/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const service = createDealCapacityService(createPrismaDealCapacityStore(prisma));
export const { GET, PATCH } = createDealItemHandlers(service);
