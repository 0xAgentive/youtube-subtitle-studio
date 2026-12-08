import type { JobItemsRepository, JobsRepository } from '@subtitle-studio/persistence';

export interface ReconciliationReport {
  reconciledItemsCount: number;
  timestamp: string;
}

export function reconcileOnStartup(
  itemsRepo: JobItemsRepository,
  jobsRepo: JobsRepository
): ReconciliationReport {
  const { reconciledCount } = itemsRepo.reconcileInterruptedItemsOnStartup();

  return {
    reconciledItemsCount: reconciledCount,
    timestamp: new Date().toISOString(),
  };
}
