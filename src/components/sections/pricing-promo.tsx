'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Check, Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CREW_FREE_PLAN, CREW_PAID_PLAN } from '@/lib/crew-plans';

const plans = [
    {
        name: CREW_FREE_PLAN.name,
        price: CREW_FREE_PLAN.price,
        priceSuffix: CREW_FREE_PLAN.priceSuffix,
        description: CREW_FREE_PLAN.description,
        features: [...CREW_FREE_PLAN.features],
        cta: CREW_FREE_PLAN.cta,
        href: '/offers'
    },
    {
        name: CREW_PAID_PLAN.name,
        price: CREW_PAID_PLAN.price,
        priceSuffix: CREW_PAID_PLAN.priceSuffix,
        description: CREW_PAID_PLAN.description,
        features: [...CREW_PAID_PLAN.features],
        cta: CREW_PAID_PLAN.cta,
        highlighted: true,
        href: '/offers'
    },
];


export default function PricingPromo() {
    return (
        <section id="pricing-promo" className="bg-header text-header-foreground border-y border-primary/10 py-16 sm:py-24">
            <div className="container mx-auto px-4">
                <div className="mx-auto grid max-w-4xl gap-6 md:grid-cols-2">
                    {plans.map((plan) => (
                        <Card key={plan.name} className={cn(plan.highlighted && 'border-primary')}>
                            <CardHeader>
                                {plan.highlighted ? (
                                  <div className="mb-2 inline-flex items-center gap-1 text-xs font-semibold">
                                    <Star className="h-3 w-3 fill-current" /> Recommended
                                  </div>
                                ) : null}
                                <CardTitle>{plan.name}</CardTitle>
                                <CardDescription>{plan.description}</CardDescription>
                                <p className="text-3xl font-bold">{plan.price}<span className="text-sm font-medium">{plan.priceSuffix}</span></p>
                            </CardHeader>
                            <CardContent>
                                <ul className="space-y-2 text-sm">
                                    {plan.features.map((feature) => (
                                        <li key={feature} className="flex items-start gap-2">
                                            <Check className="mt-0.5 h-4 w-4" />
                                            {feature}
                                        </li>
                                    ))}
                                </ul>
                            </CardContent>
                            <CardFooter>
                                <Button asChild className="w-full">
                                    <Link href={plan.href}>{plan.cta}</Link>
                                </Button>
                            </CardFooter>
                        </Card>
                    ))}
                </div>
            </div>
        </section>
    );
}
