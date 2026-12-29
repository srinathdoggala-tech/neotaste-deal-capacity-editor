import { Prisma } from "@prisma/client";

import { prisma } from "@/server/db";
import type { DealView } from "@/server/deals/model";
import { createDealCapacityService, createPrismaDealCapacityStore } from "@/server/deals/service";
import { DealsEditor } from "./deals-editor";

export const dynamic = "force-dynamic";

function describeLoadError(error: unknown) {
  if (
    error instanceof Prisma.PrismaClientInitializationError ||
    (error instanceof Prisma.PrismaClientKnownRequestError &&
      ["P1001", "P1002", "P1008", "P2021"].includes(error.code))
  ) {
    return "PostgreSQL is not reachable yet or migrations have not been applied.";
  }
  return "Deals could not be loaded from PostgreSQL.";
}

export default async function DealsPage() {
  const service = createDealCapacityService(createPrismaDealCapacityStore(prisma));
  let initialDeals: DealView[] = [];
  let initialError: string | null = null;

  try {
    initialDeals = await service.listDeals();
  } catch (error) {
    initialError = describeLoadError(error);
  }

  return <DealsEditor initialDeals={initialDeals} initialError={initialError} />;
}
