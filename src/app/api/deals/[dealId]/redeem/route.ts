import { prisma } from "@/server/db";
import { createDealRedeemHandlers } from "@/server/deals/http";
import { createDealCapacityService, createPrismaDealCapacityStore } from "@/server/deals/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const service = createDealCapacityService(createPrismaDealCapacityStore(prisma));
export const { POST } = createDealRedeemHandlers(service);
