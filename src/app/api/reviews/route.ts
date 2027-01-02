import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getAuthContext } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { createNotification } from '@/lib/security';
import { handleApiError } from '@/lib/api-utils';
import { SUPPORT_CONTACT } from '@/lib/plans';

const PLAY_STORE_PACKAGE = 'zw.co.smartbooks263.twa';
const PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${PLAY_STORE_PACKAGE}`;

const createReviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  title: z.string().max(120).optional().nullable(),
  comment: z.string().max(1500).default(''),
  platform: z.enum(['WEB', 'ANDROID', 'IOS', 'DESKTOP']).default('WEB'),
});

export async function GET() {
  try {
    const ctx = await getAuthContext();
    const [reviews, totalCount, ratingGroups] = await Promise.all([
      prisma.appReview.findMany({
        where: { isPublished: true },
        orderBy: [{ createdAt: 'desc' }],
        take: 40,
        select: {
          id: true,
          companyId: true,
          companyName: true,
          reviewerName: true,
          rating: true,
          title: true,
          comment: true,
          platform: true,
          createdAt: true,
        },
      }),
      prisma.appReview.count({ where: { isPublished: true } }),
      prisma.appReview.groupBy({
        by: ['rating'],
        where: { isPublished: true },
        _count: { rating: true },
      }),
    ]);

    const breakdown: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    let weightedSum = 0;
    for (const g of ratingGroups) {
      const stars = Math.min(5, Math.max(1, Number(g.rating)));
      const cnt = Number(g._count.rating);
      breakdown[stars] = (breakdown[stars] ?? 0) + cnt;
      weightedSum += stars * cnt;
    }
    const averageRating =
      totalCount > 0 ? Number((weightedSum / totalCount).toFixed(2)) : 5;

    const myReview = ctx
      ? await prisma.appReview.findFirst({
          where: { companyId: ctx.company.id, userId: ctx.user.id },
          orderBy: { updatedAt: 'desc' },
        })
      : null;

    return NextResponse.json({
      averageRating,
      totalReviews: totalCount,
      breakdown,
      reviews,
      myReview,
      playStoreUrl: PLAY_STORE_URL,
      packageName: PLAY_STORE_PACKAGE,
    });
  } catch (err) {
    return handleApiError(err, '/api/reviews');
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    const body = createReviewSchema.parse(await req.json());
    const companyLabel = ctx.company.tradingName || ctx.company.name;
    const cleanTitle = body.title?.trim() || `${body.rating}/5 Star Rating`;
    const cleanComment =
      body.comment.trim() || `Rated 263 Smart Books ${body.rating}/5 stars.`;

    const existing = await prisma.appReview.findFirst({
      where: { companyId: ctx.company.id, userId: ctx.user.id },
    });

    const review = existing
      ? await prisma.appReview.update({
          where: { id: existing.id },
          data: {
            rating: body.rating,
            title: cleanTitle,
            comment: cleanComment,
            platform: body.platform,
            companyName: companyLabel,
            reviewerName: ctx.user.name,
            isPublished: true,
          },
        })
      : await prisma.appReview.create({
          data: {
            companyId: ctx.company.id,
            companyName: companyLabel,
            userId: ctx.user.id,
            reviewerName: ctx.user.name,
            rating: body.rating,
            title: cleanTitle,
            comment: cleanComment,
            platform: body.platform,
            isPublished: true,
          },
        });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'SYSTEM_SETTINGS',
      action: 'USER_RATING_REVIEW',
      entityType: 'AppReview',
      entityId: review.id,
      reference: `${body.rating}/5 Stars - ${cleanTitle}`,
      details: {
        rating: body.rating,
        platform: body.platform,
        supportEmail: SUPPORT_CONTACT.email,
      },
    });

    await createNotification({
      companyId: ctx.company.id,
      category: 'SYSTEM_ERROR',
      severity: 'INFO',
      title: `Thank you for your ${body.rating}/5 star review`,
      message: `${cleanComment} — Share 263 Smart Books or rate us on Google Play.`,
    });

    return NextResponse.json({
      ok: true,
      review,
      playStoreUrl: PLAY_STORE_URL,
    });
  } catch (err) {
    return handleApiError(err, '/api/reviews');
  }
}
