// Adds a service from a file made by another user. It never changes a service that
// exists: the file could make its own address official for Microsoft.

import { t } from '../shared/i18n.ts';
import { fromServiceFile, serviceProblems, type ServiceFile } from '../shared/service-file.ts';
import { sameName } from '../shared/services.ts';
import { editServices } from '../shared/storage.ts';
import { refuseSharedSuffix } from './lists.ts';

export async function importService(data: unknown): Promise<void> {
  if (serviceProblems(data).length) throw new Error(t('errServiceFile'));
  const file = data as ServiceFile;
  await Promise.all(file.legitDomains.map(refuseSharedSuffix));
  await editServices((services) => {
    if (services.some((s) => sameName(s.name, file.name))) throw new Error(t('errServiceExists', file.name));
    services.push(fromServiceFile(file, Date.now()));
  });
}
