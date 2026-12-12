import { describe, expect, it } from 'vitest';

import { missingApprovalFlags } from './record-flags';

describe('a sentence saying a standing approval is missing (L-518)', () => {
  const standing = [{ stageId: 'outreach', label: 'Outreach', names: ['Outreach'], version: 3 }];
  it('is flagged when it names the record at its approved version or at none', () => {
    expect(missingApprovalFlags('Outreach and Screening are not yet approved.', standing)).toEqual([
      'Flag: this record says "Outreach and Screening are not yet approved.", but Outreach v3 is approved.',
    ]);
    expect(missingApprovalFlags('No approval for Outreach v3 is on record.', standing)).toHaveLength(1);
  });
  it('is left when it names an earlier version or no standing record', () => {
    expect(missingApprovalFlags('Outreach v2 was not approved.', standing)).toEqual([]);
    expect(missingApprovalFlags('Screening is not yet approved.', standing)).toEqual([]);
    expect(missingApprovalFlags('Outreach v3 is approved.', standing)).toEqual([]);
  });
});
