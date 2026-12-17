'use client';

import {
  BarChart3,
  Calendar,
  FileText,
  Shield,
  Star,
} from '@tuturuuu/icons/lucide';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@tuturuuu/ui/accordion';
import { motion, type Variants } from 'framer-motion';
import {
  SolutionBadge,
  SolutionCard,
  SolutionGradientHeadline,
  SolutionLinkButton,
} from '../solution-page-primitives';

export default function HealthcarePage() {
  const features = [
    {
      title: 'Scheduling',
      description: 'Shared calendars for your team.',
      icon: <Calendar className="h-6 w-6" />,
    },
    {
      title: 'Analytics Dashboard',
      description: 'Reports on your finances and stock.',
      icon: <BarChart3 className="h-6 w-6" />,
    },
    {
      title: 'Invoicing',
      description: 'Create and track invoices.',
      icon: <FileText className="h-6 w-6" />,
    },
  ];

  const enhancedFaqs = [
    {
      question: 'What support do you provide?',
      answer:
        'We provide technical support, comprehensive training, and dedicated account management.',
    },
  ];

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: { staggerChildren: 0.2 },
    },
  } satisfies Variants;

  const itemVariants = {
    hidden: { y: 20, opacity: 0 },
    visible: {
      y: 0,
      opacity: 1,
      transition: { duration: 0.5 },
    },
  } satisfies Variants;

  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={containerVariants}
      className="container mx-auto mt-8 flex max-w-6xl flex-col gap-6 px-3 py-16 lg:gap-14 lg:py-24"
    >
      {/* Hero Section */}
      <motion.div variants={itemVariants} className="mb-8 text-center">
        <SolutionBadge className="mb-4">
          Workspace for Healthcare Operations
        </SolutionBadge>
        <h1 className="mb-4 text-balance text-center font-bold text-2xl tracking-tight md:text-4xl lg:text-6xl">
          <SolutionGradientHeadline>
            Transform Your Healthcare Practice
          </SolutionGradientHeadline>
        </h1>
        <p className="mx-auto max-w-2xl text-lg text-muted-foreground">
          Coordinate your team's tasks, schedules, inventory and everyday
          operations.
        </p>
        <div className="mt-8 flex justify-center gap-4">
          <SolutionLinkButton href="/contact">Get Started</SolutionLinkButton>
          <SolutionLinkButton href="/pricing" variant="outline">
            View Pricing
          </SolutionLinkButton>
        </div>
      </motion.div>

      {/* Hero Image */}
      {/* <motion.div
        variants={itemVariants}
        whileHover={{ scale: 1.02 }}
        className="from-primary/10 to-primary/5 relative mx-auto mb-24 aspect-[1.67] w-full max-w-5xl overflow-hidden rounded-xl border bg-linear-to-br"
      >
        <div className="absolute inset-0 flex items-center justify-center">
          <Image
            src={
              activeTheme === 'dark'
                ? '/media/marketing/healthcare/healthcare-dark.jpeg'
                : '/media/marketing/healthcare/healthcare-light.jpeg'
            }
            alt="Healthcare Management Interface"
            width={2980}
            height={1786}
            className="object-cover"
          />
        </div>
      </motion.div> */}

      {/* Trust Indicators */}
      <section className="mb-24">
        <SolutionCard className="border-primary bg-primary/5 p-8">
          <div className="mx-auto flex max-w-4xl flex-col items-center gap-4 text-center">
            <Shield className="h-12 w-12 text-primary" />
            <h2 className="font-bold text-2xl">
              Trusted by Healthcare Professionals
            </h2>
            <p className="text-muted-foreground">
              Join thousands of healthcare providers who have transformed their
              practice with our platform.
            </p>
          </div>
        </SolutionCard>
      </section>

      {/* Features Grid */}
      <motion.section variants={itemVariants} className="mb-24">
        <h2 className="mb-12 text-center font-bold text-3xl">
          What You Can Use
        </h2>
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {features.map((feature) => (
            <motion.div
              key={feature.title}
              variants={itemVariants}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
            >
              <SolutionCard className="h-full p-6 transition-colors hover:border-primary">
                <div className="mb-4 flex items-center gap-3">
                  <div className="text-primary">{feature.icon}</div>
                  <h3 className="font-semibold text-xl">{feature.title}</h3>
                </div>
                <p className="text-muted-foreground">{feature.description}</p>
              </SolutionCard>
            </motion.div>
          ))}
        </div>
      </motion.section>

      {/* Success Story */}
      <motion.section variants={itemVariants} className="mb-24">
        <SolutionCard className="overflow-hidden">
          <div className="grid md:grid-cols-2">
            <div className="p-8">
              <Star className="mb-4 h-8 w-8 text-primary" />
              <h2 className="mb-4 font-bold text-2xl">Success Story</h2>
              <p className="mb-4 text-muted-foreground">
                "This platform has revolutionized how we deliver healthcare.
                Patient satisfaction has improved dramatically, and our
                administrative processes are more efficient than ever."
              </p>
              <p className="font-semibold">- Dr. James Wilson</p>
              <p className="text-muted-foreground text-sm">
                Medical Director, Advanced Care Clinic
              </p>
            </div>
            <div className="flex items-center justify-center bg-primary/5 p-8">
              <div className="grid gap-4 text-center">
                <div>
                  <div className="mb-2 font-bold text-3xl text-primary">
                    40%
                  </div>
                  <div className="text-muted-foreground text-sm">
                    Time Saved
                  </div>
                </div>
                <div>
                  <div className="mb-2 font-bold text-3xl text-primary">
                    95%
                  </div>
                  <div className="text-muted-foreground text-sm">
                    Patient Satisfaction
                  </div>
                </div>
                <div>
                  <div className="mb-2 font-bold text-3xl text-primary">
                    50%
                  </div>
                  <div className="text-muted-foreground text-sm">
                    Reduced Errors
                  </div>
                </div>
              </div>
            </div>
          </div>
        </SolutionCard>
      </motion.section>

      {/* FAQ Section */}
      <motion.section variants={itemVariants}>
        <h2 className="mb-12 text-center font-bold text-3xl">
          Frequently Asked Questions
        </h2>
        <Accordion type="single" className="grid h-fit gap-4" collapsible>
          {enhancedFaqs.map((faq, index) => (
            <AccordionItem key={`faq-${index + 1}`} value={`item-${index}`}>
              <AccordionTrigger>{faq.question}</AccordionTrigger>
              <AccordionContent>{faq.answer}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </motion.section>

      {/* CTA Section */}
      <motion.section variants={itemVariants} className="mt-24 text-center">
        <SolutionCard className="border-primary bg-primary/5 p-12">
          <h2 className="mb-4 font-bold text-3xl">
            Ready to Transform Your Healthcare Practice?
          </h2>
          <p className="mx-auto mb-8 max-w-2xl text-muted-foreground">
            Join leading healthcare providers using our platform.
          </p>
          <div className="flex justify-center gap-4">
            <SolutionLinkButton href="/contact">Get Started</SolutionLinkButton>
            <SolutionLinkButton href="/pricing" variant="outline">
              View Pricing
            </SolutionLinkButton>
          </div>
        </SolutionCard>
      </motion.section>
    </motion.div>
  );
}
