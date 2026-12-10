import { PrismaClient } from '@prisma/client'
import { STATEMENT_DESCRIPTOR, shipFromName } from '../src/lib/discretion'

const prisma = new PrismaClient()

const knowledgeEntries = [
    // Every answer here must be true today. Checked against the code and the legal pages on
    // 2026-12-10. Product specifics (materials, battery, waterproofing) live on product pages,
    // not here. Before adding an entry, find the code or page that makes it true.

    // ==========================================
    // SHIPPING
    // ==========================================
    {
        question: 'What are your shipping options?',
        answer: 'Shipping is one flat rate: **$12**, and **free on orders of $75 or more**.\n\nOrders usually ship within 1–2 business days. Delivery times are estimates, and each product page shows its own. When your order ships, we email you the tracking number.',
        category: 'shipping',
        keywords: 'shipping,delivery,ship,how long,delivery time,cost,free shipping,standard',
        intent: 'shipping_info',
    },
    {
        question: 'Do you ship internationally?',
        answer: 'We ship to the **United States, Canada, the United Kingdom and Australia**. The rate is the same everywhere: $12, free on orders of $75 or more.\n\nOrders crossing a border can be held up by customs, which we can\'t control. We don\'t ship to other countries yet.',
        category: 'shipping',
        keywords: 'international,worldwide,global,overseas,outside US,canada,uk,australia,europe,countries',
        intent: 'shipping_info',
    },
    {
        question: 'Is your packaging discreet?',
        answer: `Yes. Orders ship in a **plain, unmarked box** by default, with nothing on the outside that says what is inside. The sender shows as **${shipFromName()}**.\n\nCard payments show **${STATEMENT_DESCRIPTOR}** on your statement, and our emails never name what you bought.`,
        category: 'shipping',
        keywords: 'discreet,packaging,plain box,unmarked,privacy,private,confidential,discrete',
        intent: 'privacy_security',
    },
    {
        question: 'How do I track my order?',
        answer: 'You can track your order two ways:\n\n1. Open **Track Order** and enter your order reference (it starts with CAL- and is in your confirmation email)\n2. Sign in and open **My Orders**\n\nWhen your order ships, we email you the tracking number.',
        category: 'shipping',
        keywords: 'track,tracking,where,package,order status,tracking number',
        intent: 'order_status',
    },

    // ==========================================
    // RETURNS & EXCHANGES
    // ==========================================
    {
        question: 'What is your return policy?',
        answer: 'You have **30 days** to return unopened products in their original packaging. For hygiene reasons, opened products can\'t be returned unless they are faulty.\n\n• We send a **prepaid label** for faulty or wrong items; otherwise you pay return postage\n• Please report damaged items within **48 hours** of delivery\n• Refunds go back to your original payment method within **5–7 business days** of us receiving the return\n• Gift cards and digital products can\'t be returned\n\nFull details: /legal/returns',
        category: 'returns',
        keywords: 'return,refund,exchange,send back,money back,return policy,30 day',
        intent: 'returns',
    },
    {
        question: 'How do I start a return?',
        answer: 'To start a return:\n\n1. Sign in and open **Returns** (calo.one/returns)\n2. Choose the delivered order and the items to return\n3. Tell us why, and how you\'d like to be refunded\n\nWe review every request within 1–2 business days and email you what to do next. For faulty or wrong items we send a prepaid label. You can also email returns@calo.one with your order number.',
        category: 'returns',
        keywords: 'start return,how to return,return process,return label,send back',
        intent: 'returns',
    },
    {
        question: 'My item arrived damaged or defective',
        answer: 'We\'re sorry about that. Please tell us within **48 hours** of delivery.\n\nEmail support@calo.one with your order number and a photo of the damage or fault, or start a return from your account. For faulty or wrong items we send a prepaid return label, and refund your original payment method within 5–7 business days of receiving the item.',
        category: 'returns',
        keywords: 'damaged,broken,defective,wrong item,not working,quality issue,malfunction,faulty',
        intent: 'returns',
    },

    // ==========================================
    // PAYMENT
    // ==========================================
    {
        question: 'What payment methods do you accept?',
        answer: 'Checkout shows the methods available for your order. They can include:\n\n• **Credit and debit cards**, processed by Stripe\n• **Bank transfer**: we email you the account details, and your order ships once the payment arrives (unpaid orders are cancelled after 7 days)\n• **Cryptocurrency**, through Coinbase Commerce\n\nYou can also use a **calo. gift card** and a **promo code** at checkout. Card details never touch our servers.',
        category: 'payment',
        keywords: 'payment,pay,credit card,debit,crypto,bitcoin,bank transfer,gift card,promo code,coupon,discount',
        intent: 'payment_help',
    },
    {
        question: 'What shows on my billing statement?',
        answer: `Card payments show **"${STATEMENT_DESCRIPTOR}"** on your statement, and nothing that reveals what you bought. Your bank decides the exact layout.\n\nCrypto payments show no card statement line. Bank transfers go to the account named in your payment instructions.`,
        category: 'payment',
        keywords: 'billing,statement,credit card statement,charge,shows,description,discreet billing',
        intent: 'privacy_security',
    },
    {
        question: 'Do you have any discounts or promotions?',
        answer: 'You can save in these ways:\n\n• **Promo codes**: enter them at checkout in the discount field\n• **Points**: earn 1 point per $1 once your order is delivered, and use them at checkout (100 points = $1)\n• **Free shipping** on orders of $75 or more',
        category: 'payment',
        keywords: 'discount,promo,promotion,sale,coupon,save,deal,offer,code',
        intent: 'payment_help',
    },

    // ==========================================
    // PRIVACY & SECURITY
    // ==========================================
    {
        question: 'Is my personal data safe?',
        answer: 'We keep only what an order needs, and we never sell your data or share it for marketing.\n\n• **Encrypted in transit**: the whole site runs over HTTPS\n• **Card details never touch our servers**: payments are handled by Stripe\n• **Delete your account any time** in Account → Security\n• **Emails**: besides order and account messages, we only send what you sign up for\n\nSee our Privacy Policy for the full picture.',
        category: 'privacy',
        keywords: 'privacy,data,secure,safe,security,information,personal data,hack,breach',
        intent: 'privacy_security',
    },
    {
        question: 'Can I browse and shop anonymously?',
        answer: 'You can browse the whole shop without an account. To place an order you need one, and it only takes an email address and a password.\n\nOrders ship in plain packaging by default, and card payments show a neutral name on your statement.',
        category: 'privacy',
        keywords: 'anonymous,guest,without account,no account,browse privately,guest checkout',
        intent: 'privacy_security',
    },

    // ==========================================
    // PRODUCT CARE
    // ==========================================
    {
        question: 'How do I clean and care for my products?',
        answer: 'A few general tips:\n\n• **Before and after each use**: wash with warm water and mild soap or a toy cleaner\n• **Silicone products**: use a water-based lubricant, as silicone-based ones can damage silicone\n• **Storage**: keep clean, dry and out of direct sunlight\n• **Rechargeable items**: charge fully before first use, and don\'t leave them plugged in indefinitely\n\nFor a specific product, follow the care notes that come with it.',
        category: 'product_care',
        keywords: 'clean,cleaning,care,wash,maintain,storage,store,hygiene,sanitize',
        intent: 'warranty_care',
    },
    {
        question: 'What materials are your products made from?',
        answer: 'Each product\'s materials are listed on its product page, in the **Material** section. If you have a sensitivity, such as to latex, check that section before you buy, or ask us at support@calo.one.',
        category: 'product_care',
        keywords: 'material,silicone,body safe,phthalate,latex,hypoallergenic,chemicals,safe',
        intent: 'product_inquiry',
    },
    {
        question: 'What lubricant should I use?',
        answer: 'A general rule:\n\n• **Water-based**: the safest choice, works with most materials\n• **Silicone-based**: not with silicone products, as it can damage them\n• **Oil-based**: not with latex\n\nIf a product comes with its own advice, follow that.',
        category: 'product_care',
        keywords: 'lubricant,lube,water based,silicone based,compatible,use with',
        intent: 'product_inquiry',
    },

    // ==========================================
    // ACCOUNT
    // ==========================================
    {
        question: 'How do I create an account?',
        answer: 'It takes a minute:\n\n1. Click the **account icon** at the top of the page\n2. Choose **Sign up**, then enter your details and a password\n3. Open the email we send you and confirm your address\n\nYou need an account to place an order. It also gives you order tracking, a wishlist and points on your purchases.',
        category: 'account',
        keywords: 'create account,sign up,register,new account,join',
        intent: 'account_help',
    },
    {
        question: 'I forgot my password',
        answer: 'No problem. To reset it:\n\n1. Go to the sign-in page and click **Forgot password?**\n2. Enter your email address\n3. Open the email we send you (check spam too) and follow the link\n4. Choose a new password\n\nThe link works for **1 hour**. If it has expired, ask for a new one.',
        category: 'account',
        keywords: 'forgot password,reset password,can\'t login,locked out,password recovery',
        intent: 'account_help',
    },
    {
        question: 'How do I delete my account?',
        answer: 'You can delete it yourself: sign in, go to **Account → Security** and choose **Delete Account**. You\'ll be asked for your password.\n\nYour personal details are removed straight away. Order records are kept without them, for legal and accounting reasons. You can\'t delete your account while an order is still on its way or a subscription is active. Need help? Email privacy@calo.one.',
        category: 'account',
        keywords: 'delete account,remove account,close account,erase data,gdpr',
        intent: 'account_help',
    },

    // ==========================================
    // GENERAL / ABOUT
    // ==========================================
    {
        question: 'What is calo.?',
        answer: 'calo. is a private, considered place to shop for intimate wellness. We care about quality, privacy and plain talk.\n\nOrders ship in plain packaging by default, and what you buy stays between you and us.',
        category: 'general',
        keywords: 'what is calo,about calo,what is calor,about calor,who are you,what do you sell,about us,company',
        intent: 'general',
    },
    {
        question: 'How can I contact customer support?',
        answer: 'We\'re here to help:\n\n• **Email**: support@calo.one\n• **Support chat**: calo.one/support, private, no account needed\n• **Support ticket**: sign in and open Account → Support\n\nFor returns, email returns@calo.one.',
        category: 'general',
        keywords: 'contact,support,help,customer service,email,phone,hours,reach',
        intent: 'general',
    },
    {
        question: 'Do you offer gift wrapping or gift cards?',
        answer: '**Gift cards**: choose $25, $50, $100, $150, $200 or $250, or any amount from $5 to $500. They\'re sent by email, now or on a date you pick, with an optional message. Gift cards can\'t be returned.\n\nIf gift wrapping is available for your order, you\'ll see it at checkout.',
        category: 'general',
        keywords: 'gift,gift card,gift wrapping,present,gift set,bundle',
        intent: 'general',
    },
    {
        question: 'Are your products age-restricted?',
        answer: 'Yes. calo. is for adults: you must be at least 18, or the age of majority where you live. We ask you to confirm you are an adult before you pay; we do not check ID.',
        category: 'general',
        keywords: 'age,18,restricted,adult,age verification,minor',
        intent: 'general',
    },

    // ==========================================
    // PRODUCTS
    // ==========================================
    {
        question: 'What sizes are available?',
        answer: 'Measurements are on each product page, in the **Dimensions** section, in centimetres. There is also a Size Guide at calo.one/size-guide. If you\'re unsure what suits you, the Quiz at calo.one/quiz can point you in a direction.',
        category: 'products',
        keywords: 'size,dimension,length,width,how big,inches,centimeters,centimetres,fit,small,large,measurement',
        intent: 'product_inquiry',
    },
    {
        question: 'Do you have products for beginners?',
        answer: 'Yes, everyone is welcome here. Our **Quiz** asks about your experience and preferences and suggests products to match: calo.one/quiz. If you\'d rather ask a person, email support@calo.one.',
        category: 'products',
        keywords: 'beginner,first time,new to,starter,entry level,never used,recommendation',
        intent: 'product_recommendation',
    },

    // ==========================================
    // POINTS
    // ==========================================
    {
        question: 'Do you have a VIP or rewards program?',
        answer: 'You earn points on your orders and can spend them on rewards in your account. A VIP program with tiers is not available yet.',
        category: 'general',
        keywords: 'vip,loyalty,rewards,points,membership,tier,bronze,silver,gold,platinum',
        intent: 'general',
    },
    {
        question: 'How do I earn and redeem points?',
        answer: '**Earn points:** 1 point for every $1 you spend, added once your order is delivered.\n\n**Use points:**\n• Apply them at checkout: 100 points = $1 off\n• Or spend them in Account → Rewards Store\n\nSee your balance in Account → Loyalty Points.',
        category: 'general',
        keywords: 'redeem points,earn points,how many points,points balance,use points',
        intent: 'general',
    },

    // ==========================================
    // READING
    // ==========================================
    {
        question: 'Do you have educational content?',
        answer: 'Yes. Our **Journal** at calo.one/blog has articles on wellness, relationships and getting started. We add new pieces over time.',
        category: 'general',
        keywords: 'education,learn,guide,article,blog,journal,wellness,health,information,advice',
        intent: 'general',
    },
]

async function main() {
    console.log('🌱 Seeding chatbot knowledge base...\n')

    // Clear existing entries
    const deleted = await prisma.chatbotKnowledge.deleteMany()
    console.log(`  Cleared ${deleted.count} existing entries`)

    // Insert new entries
    let created = 0
    for (const entry of knowledgeEntries) {
        await prisma.chatbotKnowledge.create({ data: entry })
        created++
        process.stdout.write(`  Creating entries... ${created}/${knowledgeEntries.length}\r`)
    }

    console.log(`\n✅ Successfully seeded ${created} knowledge entries!\n`)

    // Show summary by category
    const categories = await prisma.chatbotKnowledge.groupBy({
        by: ['category'],
        _count: true,
    })
    console.log('  📊 Entries by category:')
    for (const cat of categories) {
        console.log(`     ${cat.category}: ${cat._count} entries`)
    }
}

main()
    .then(async () => {
        await prisma.$disconnect()
    })
    .catch(async (e) => {
        console.error('❌ Seed failed:', e)
        await prisma.$disconnect()
        process.exit(1)
    })
