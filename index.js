require('dotenv').config()
const express = require('express')
const cors = require('cors')
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb')
const admin = require('firebase-admin')
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const port = process.env.PORT || 3000
const decoded = Buffer.from(process.env.FIREBASE_SERVICE_KEY, 'base64').toString(
  'utf-8'
)
const serviceAccount = JSON.parse(decoded)
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
})

const app = express()
// middleware
app.use(
  cors({
    origin: [
      'http://localhost:5173',
      'http://localhost:5174',
      'https://b12-m11-session.web.app',
    ],
    credentials: true,
    optionSuccessStatus: 200,
  })
)
app.use(express.json())

// jwt middlewares
const verifyJWT = async (req, res, next) => {
  const token = req?.headers?.authorization?.split(' ')[1]
  console.log(token)
  if (!token) return res.status(401).send({ message: 'Unauthorized Access!' })
  try {
    const decoded = await admin.auth().verifyIdToken(token)
    req.tokenEmail = decoded.email
    console.log(decoded)
    next()
  } catch (err) {
    console.log(err)
    return res.status(401).send({ message: 'Unauthorized Access!', err })
  }
}

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(process.env.MONGODB_URI, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
})


async function run() {
  try {

    const db = client.db('plantsDB');
    const plantsCollection = db.collection('plants')
    const ordersCollection = db.collection('orders')
    const userCollection = db.collection('users')
    const sellerRequestCollection = db.collection('sellerRequest');

    //! ALL ROLE MIDDLEWARE SECTION START

    // VERIFY ADMIN ROLE FUNCTION
    const verifyAdmin = async (req,res,next) => {

      const email = req.tokenEmail;
      
      const user = await userCollection.findOne({email});

      if(!user || user?.role !== 'admin'){
         return res.status(409).json({message: 'Admin only Actions!'})
      };

      next()
       
    };


     // VERIFY SELLER ROLE FUNCTION
    const verifySeller = async (req,res,next) => {

      const email = req.tokenEmail;
      
      const user = await userCollection.findOne({email});

      if(!user || user?.role !== 'seller'){
         return res.status(409).json({message: 'Seller only Actions!'})
      };

      next()
       
    };


    //! ALL ROLE MIDDLEWARE SECTION END

    // Save add plants data in DB
    app.post('/plants', verifyJWT,verifySeller, async (req, res) => {
      const plantsData = req.body;
      const result = await plantsCollection.insertOne(plantsData)
      res.json(result)
    })

    // get all plants Data in database 
    app.get('/plants', async (req, res) => {
      const result = await plantsCollection.find().toArray()
      res.json(result);
    })

    // get data for plant details page
    app.get('/plants/:id', verifyJWT,  async (req, res) => {
      const { id } = req.params;
      const query = { _id: new ObjectId(id) }
      const result = await plantsCollection.findOne(query)
      res.json(result);
    })

    // STRIPE PAYMENT API
    app.post('/create-checkout-session', async (req, res) => {

      try {
        const paymentInfo = req.body;

        const session = await stripe.checkout.sessions.create({
          line_items: [
            {
              price_data: {
                currency: 'USD',
                unit_amount: paymentInfo?.price * 100,
                product_data: {
                  name: paymentInfo.name,
                  description: paymentInfo.description,
                  images: [paymentInfo?.image]
                }
              },
              quantity: 1,
            },
          ],
          mode: 'payment',
          customer_email: paymentInfo?.customer.email,
          metadata: {
            plantId: paymentInfo?.plantId,
            customerName: paymentInfo.customer.name,
            customerEmail: paymentInfo.customer.email,
          },
          success_url: `${process.env.CLIENT_DOMAIN}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${process.env.CLIENT_DOMAIN}/plant/69257eef4b3f61d2effcd392`,
        })

        res.json({ url: session.url })

      } catch (er) {
        console.log(er)
        res.json(er)
      }

    })

    // POST INFORMATION FROM PAYMENT HISTORY AFTER PAYMENT
    app.post('/payment-success', async (req, res) => {
      try {

        const { sessionId } = req.body;

        const session = await stripe.checkout.sessions.retrieve(sessionId);

        const plant = await plantsCollection.findOne({
          _id: new ObjectId(session.metadata.plantId)
        });

        console.log(session)

        if (session.status === 'complete') {

          const orderInfo = {
            plantId: session.metadata.plantId,
            name: plant.name,
            image: plant.image,
            transactionId: session.payment_intent,
            customerEmail: session.metadata.customerEmail,
            status: 'pending',
            sellar: plant.saller,
            category: plant.category,
            quantity: 1,
            price: session.amount_total / 100
          }

          const result = await ordersCollection.insertOne(orderInfo);

          await plantsCollection.updateOne({ _id: new ObjectId(session.metadata.plantId) }, { $inc: { quantity: -1 } });


          return res.json({
            transactionId: session.payment_intent,
            orderId: result.insertedId,
          })

        }

        res.json(plant);
      }
      catch (er) {
        console.log(er)
      }
    })


    // GET ALL ORDER FOR CUSTOMER BY EMAIL 
    app.get('/my-orders/:email', async (req, res) => {
      try {

        const email = req.params.email;

        const query = {}

        if (email) {
          query.customerEmail = email
        }

        const result = await ordersCollection.find(query).toArray()

        res.json(result)

      }
      catch (er) {
        console.log(er)
      }
    });


    // GET ALL ORDER FOR SALLER BY EMAIL 
    app.get('/manage-orders/:email', verifyJWT, verifySeller, async (req, res) => {
      try {

        const email = req.params.email;

        const query = { 'sellar.email': email }

        const result = await ordersCollection.find(query).toArray()

        res.json(result)

      }
      catch (er) {
        console.log(er)
      }
    });


    // GET ALL ORDER FOR SALLER BY EMAIL 
    app.get('/manage-inventory/:email', verifyJWT, verifySeller, async (req, res) => {
      try {

        const email = req.params.email;

        const query = { 'sellar.email': email }

        const result = await plantsCollection.find(query).toArray()

        res.json(result)

      }
      catch (er) {
        console.log(er)
      }
    })


    //USER DATA SAVE OR UPDATE IN DATABASE 
    app.post('/user', async (req, res) => {
      try {

        const userData = req.body;

        userData.created_at = new Date().toISOString();

        userData.last_loggedIn = new Date().toISOString();

        userData.role = 'customer'

        const query = {email: userData.email}

        const alreadyExsits = await userCollection.findOne(query)

        if(alreadyExsits){
         
          const updateDoc = {
            $set: {
              last_loggedIn: new Date().toISOString()
            }
          }

          const result = await userCollection.updateOne(query,updateDoc)

          return res.json(result)
        }

        const result = await userCollection.insertOne(userData)

        res.json(result)
      }
      catch (er) {
        console.log(er)
      }
    })


    // GET USER ROLE 
    app.get('/user/role/:email',async(req,res) => {

      const email = req.params.email;

      const query = {email: email};

      const result = await userCollection.findOne(query);
      
      res.json({role: result?.role});
    });


    // INSERT SELLER REQUEST IN DATABASE 
    app.post('/become-seller',verifyJWT, verifySeller, async(req,res) => {

      const email = req.tokenEmail;

      const alreadyExists = await sellerRequestCollection.findOne({email})

      if(alreadyExists){
        return res.status(409).json({message:'Already Requested. please wait!'})
      }

      const result = await sellerRequestCollection.insertOne({email});

      res.json(result);
      
    })



    // GET ALL SELLER REQUEST DATA FROM DATABASE FOR ADMIN 
    app.get('/seller-requests',verifyJWT,verifyAdmin, async(req,res) => {

      const result = await sellerRequestCollection.find().toArray()
      res.json(result)
    })



    // UPDATE USER ROLE 
    app.patch('/update-role',verifyJWT, verifyAdmin, async(req,res) => {

      const {email,role} = req.body;

      const query = {email}

      const updateDoc = {
        $set: {
          role: role
        }
      }

      const result = await userCollection.updateOne(query,updateDoc);

      await sellerRequestCollection.deleteOne(query)

      res.json(result)
    })



    // GET ALL USER FROM MANAGE USER SECTION(admin) 
    app.get('/users', verifyJWT, verifyAdmin, async(req,res) => {

      const email = req.tokenEmail

      const query = {email:{$ne:email}}

      const result = await userCollection.find(query).toArray();

      res.json(result);

    })



    /* ========================================= */
    await client.db('admin').command({ ping: 1 })
    console.log(
      'Pinged your deployment. You successfully connected to MongoDB!'
    )
  } finally {

  }
}
run().catch(console.dir)

app.get('/', (req, res) => {
  res.send('Hello from Server..')
})

app.listen(port, () => {
  console.log(`Server is running on port ${port}`)
})
