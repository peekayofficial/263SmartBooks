import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireModuleAuth } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { TermsService } from '@/lib/services/terms-service';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('SYSTEM_SETTINGS', 'VIEW', { allowReadOnlyLookup: true });
    const terms = await TermsService.getCompanyTerms(ctx.company.id);
    return NextResponse.json({
      terms,
      formattedText: TermsService.formatCompanyTermsSnapshot(terms),
      systemDefaults: TermsService.SYSTEM_DEFAULT_COMPANY_TERMS,
    });
  } catch (err) {
    return handleApiError(err, '/api/settings/terms');
  }
}

const updateTermsSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('SAVE_TERMS'),
    items: z
      .array(
        z.object({
          title: z.string().min(1).max(120),
          body: z.string().min(1).max(2000),
        })
      )
      .min(1)
      .max(20),
  }),
  z.object({
    action: z.literal('RESTORE_DEFAULTS'),
  }),
]);

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SYSTEM_SETTINGS', 'CONFIGURE');
    const body = updateTermsSchema.parse(await req.json());

    const terms =
      body.action === 'RESTORE_DEFAULTS'
        ? await TermsService.restoreDefaultCompanyTerms({
            companyId: ctx.company.id,
            userId: ctx.user.id,
            userName: ctx.user.name,
            ipAddress: ctx.ipAddress,
          })
        : await TermsService.saveCompanyTerms({
            companyId: ctx.company.id,
            userId: ctx.user.id,
            userName: ctx.user.name,
            ipAddress: ctx.ipAddress,
            items: body.items,
          });

    return NextResponse.json({
      ok: true,
      terms,
      formattedText: TermsService.formatCompanyTermsSnapshot(terms),
    });
  } catch (err) {
    return handleApiError(err, '/api/settings/terms');
  }
}
