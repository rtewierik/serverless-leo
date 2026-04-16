# serverless-leo
Serverless plugin. Deploy your leo bots and microservices using serverless.

## Prerequisites

1. Must have an [AWS](https://aws.amazon.com/) account
2. [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/cli-chap-install.html) must be installed and configured
3. Must have the [Leo Platform](https://github.com/LeoPlatform/Leo#install-the-leo-platform-stack) deployed to your AWS account
4. Must have [nodejs](https://nodejs.org/en/)


## Install serverless globally
If you don't have serverless framework globally installed
```
npm install serverless -g
```

## Migrate an existing leo microservice to serverless
Copy the migrateToServerless.js file into your existing microservice directory.
```
node migrateToServerless.js
```
See additional notes within the migrateToServerless.js script.

## Create a new NodeJS Leo Microservice and Bot
```
serverless create --template-url https://github.com/LeoPlatform/serverless-leo/tree/master/templates/microservice -p my-microservice
cd my-microservice
npm install
serverless create bot --name my-bot-name
```

## Add serverless-leo to existing NodeJS project
```
npm install serverless-leo --save-dev
```

## Leo serverless.yml
```
plugins:
  - serverless-leo # Enable serverless-leo plugin

custom:
  leoStack: TestBus # Configure serverless-leo

functions:
  hello:
    handler: index.handler
    events:
      - leo: helloWorldTestQueue # Trigger Lambda from a Leo Queue
  
  world:
    handler: index.handler
    events:
      - leo:
          cron: 0 0 1 * * *  # Trigger Lambda from a Leo Cron (down to minute)
```

## Deploy your microservice
Use the standard `serverless deploy` cli command to deploy your microservice. Optional -s or -stage parameter (standard serverless).

## Examples
Requires the leo platform (bus). Step 2 in this guide: https://github.com/LeoPlatform/Leo#install-the-leo-platform-stack
##### Nodejs - https://github.com/LeoPlatform/serverless-leo/tree/master/examples/nodejs
##### Java - https://github.com/LeoPlatform/serverless-leo/tree/master/examples/java-quickstart
##### Python (incomplete) - https://github.com/LeoPlatform/serverless-leo/tree/master/examples/python

## Documentation
### Trigger lambdas from a Leo queue
Create a "bot" that will run when events are added to a queue. The events will be handled in order and only one lambda will handle events at a time.
```
hello:
  handler: index.handler
  events:
    - leo: helloWorldTestQueue
```
You can specify multiple queues for a single lambda. Each will become a separate bot, visible in the bus ui (Botmon).

#### Name bots
You can define the queue as an object and give the bot a name. Otherwise the name of the bot will be the name of the lambda plus the queue.
```
hello:
  handler: index.handler
  events:
    - leo: 
        queue: helloWorldTestQueue
        name: helloBot
```

### Trigger lambdas on a schedule
Create a "bot" that will run on a cron schedule. Only one lambda will run at any given time for a single bot.
```
world:
  handler: index.handler
  events:
    - leo:
        cron: 0 0 1 * * * 
```
The bot will be named the same as the lambda.

### Variations
Create multiple bots using the same lambda by adding "botCount". This will create the number of bots specified and pass in "botNumber" into the event when the bot is ran.
```
world:
  handler: index.handler
  events:
    - leo:
        queue: helloWorldTestQueue
        botCount: 4
```
This allows you to partition the queue, or change the configuration of the bot based on the value of the variable at run time.

### Manual bots
Create bots without a trigger by adding "register: true".
```
world:
  handler: index.handler
  events:
    - leo:
        register: true
```

### LeoRegister configuration
You can configure the plugin to use different stacks for different stages.
```
custom:
  dev:
    leoStack: TestBus
  test:
    # The arn for the LeoInstallFunction lambda in your leo platform stack.
    # This is an alternative to using the leoStack variable. EG: the bus and lambda are in different accounts.
    leoRegister: arn:aws:lambda:us-east-1:123456:function:TestBus-LeoInstallFunction-2IMP25UOQ64G
```
In this example leoStack would be used when deployed using --stage dev. leoRegister would be used when using --stage test

### Invoke local bot
You can invoke a bot to run on your local machine as if it were running in the cloud. It will respect the checkpoint and update it as it progresses.
##### Run it locally with this command (from the main microservice directory)
```
serverless invoke-bot -s test -f your_function_name
```
#### Options - in order to run a specific bot there are additional options you can pass
##### -f/--functionName The name of the function the bot uses.
##### -s/--stage The stage of the microservice.
##### -n/--name The name of the bot. A regular expression will be used to compare against the prefix, suffix, name, queue, and cron on the bot.
##### -b/--botNumber The botNumber to execute. If there is no suffix/prefix/queue and there are multiple bots for the lambda, the botNumber can be used to identify the bot.

## LocalStack-backed local invokes

`serverless-leo` can transparently spin up a [LocalStack](https://localstack.cloud/)
container and route every AWS SDK call made by your locally-invoked Lambda
handler to it, instead of to a real AWS account. This enables integration
tests that verify DynamoDB writes, S3 puts, Secrets Manager reads and
RStreams events after an asynchronous flow is triggered by
`sls invoke local` — without touching a shared test / staging environment.

The handler still runs in-process under `sls invoke local`; LocalStack only
hosts the downstream services it calls.

### Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) or a
  compatible runtime (colima, Rancher Desktop) on `PATH`.
- First invoke pulls `localstack/localstack:latest` (~1.5 GB).

### Enable it

Opt in via any of the three equivalent mechanisms (CLI > env > yml):

```bash
# Per-invoke CLI flag (works with `invoke-bot`)
npx sls invoke-bot --localstack --function MyBot

# Environment variable (useful in CI or integration test harnesses)
SERVERLESS_LEO_LOCALSTACK=true npx sls invoke local --function MyFunction

# serverless.yml (persistent for the project)
custom:
  leo:
    localstack:
      enabled: true
```

Full configuration schema:

```yaml
custom:
  leo:
    localstack:
      enabled: true
      image: localstack/localstack:latest
      port: 4566
      containerName: serverless-leo-localstack
      services:          # LocalStack Community services to start
        - dynamodb
        - s3
        - kms
        - secretsmanager
        - ssm
      resetOnStart: false       # equivalent of --reset-localstack
      provisionLeoBus: true     # baked-in mock Leo bus (see below)
      region: us-east-1
      startupTimeoutMs: 120000
      seed:
        # Per-resource seed data; files are read from paths relative to
        # the service directory at provisioning time.
        secretsmanager:
          ${self:service}/${self:provider.stage}/my-secret: ./test/seed/my-secret.json
        ssm:
          some/parameter/${self:provider.stage}: ./test/seed/parameter.json
        dynamodb:
          # A JSON file of `[{ "pk": "...", ... }, ...]` items to BatchWrite
          my-table-${self:provider.stage}: ./test/seed/items.json
```

### What gets provisioned

The plugin walks `service.resources.Resources` in the compiled
CloudFormation template (post-`before:package:createDeploymentArtifacts`)
and idempotently creates these resource types in LocalStack:

| Template type                   | Notes                                                           |
|---------------------------------|-----------------------------------------------------------------|
| `AWS::DynamoDB::Table`          | GSIs, `StreamSpecification`, `TimeToLiveSpecification` supported. `ProvisionedThroughput` stripped on PAY_PER_REQUEST. |
| `AWS::S3::Bucket`               | Bucket name is lowercased to satisfy S3 naming rules.           |
| `AWS::KMS::Key` (+ `::Alias`)   | ARNs captured so env vars like `!GetAtt ...Key.Arn` resolve to LocalStack-issued ARNs. |
| `AWS::SecretsManager::Secret`   | Seed data overlays template `SecretString`.                     |
| `AWS::SSM::Parameter`           | Seed data wins over template `Value`; defaults to `'placeholder'`. |

Everything else (IAM, Lambda, API Gateway, EventBridge, Lambda layers,
`ApplicationAutoScaling`, `Custom::Install` / Leo bot registration,
`AWS::Lambda::EventSourceMapping`, etc.) is ignored — those are either
handled by the in-process handler itself or unnecessary for verifying
side-effects.

### Mock Leo bus

When `provisionLeoBus: true` (default), the plugin deploys a lightweight
mock of the Leo/RStreams bus inside LocalStack: DynamoDB tables
`LeoStream`, `LeoCron`, `LeoEvent`, `LeoSettings`, `LeoSystem`, and an
`leo-s3` bucket, with key schemas mirroring the upstream Leo bootstrap.
`RSTREAMS_CONFIG` is rewritten to point at these local resources so
`leo-sdk` calls (including `.load(bot, queue)`) succeed and their writes
can be asserted on from integration tests:

```js
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb')
const { ScanCommand } = require('@aws-sdk/lib-dynamodb')
const ddb = new DynamoDBClient({ endpoint: 'http://localhost:4566', region: 'us-east-1', credentials: { accessKeyId: 'test', secretAccessKey: 'test' } })
const events = await ddb.send(new ScanCommand({ TableName: 'LeoStream', FilterExpression: 'begins_with(#ev, :q)', ExpressionAttributeNames: { '#ev': 'event' }, ExpressionAttributeValues: { ':q': 'queue:dim' } }))
```

### How AWS traffic gets redirected

On `before:invoke:local:invoke` (and inside `invoke-bot:leo-local` when
LocalStack is enabled), the plugin:

1. Ensures the container is up; polls `http://localhost:<port>/_localstack/health`.
2. Walks the template, resolves CloudFormation intrinsics (`Ref`,
   `Fn::Sub`, `Fn::Join`, `Fn::ImportValue`, `Fn::GetAtt`, `Fn::Split`,
   `Fn::Select`), and creates each supported resource type in LocalStack.
3. Sets these environment variables (both on `process.env` and on
   `serverless.service.provider.environment`, since Serverless overlays
   `process.env` onto the Lambda's env at invoke time):
   - `AWS_ENDPOINT_URL=http://localhost:4566` (honored by AWS SDK v3 globally)
   - `AWS_ACCESS_KEY_ID=test`, `AWS_SECRET_ACCESS_KEY=test`, `AWS_REGION=us-east-1`
   - `RSTREAMS_CONFIG` pointing at the mock Leo bus
   - Any `!GetAtt X.Arn` / `Ref: X` env values are rewritten to the
     LocalStack-issued physical names / ARNs (so e.g. an `ENCRYPTION_KEY_ARN`
     env that references a KMS key defined in the template resolves to
     the local KMS key's ARN).
4. Appends `--require <plugin>/lib/localstack/preload.js` to `NODE_OPTIONS`.
   That preload runs **before** any handler `require(...)` inside the
   forked `invoke:local` Node process and:
   - Patches `aws-sdk` v2 globally if it is in the consumer's
     `node_modules` (used by `leo-sdk`), forcing endpoint + path-style S3.
   - Monkey-patches `@aws-sdk/client-s3`'s `S3Client` so every instance
     defaults to `forcePathStyle: true` (LocalStack does not reliably
     detect virtual-host-style S3 requests).
5. Skips the production `resolveConfigForLocal` code path which would
   otherwise call real CloudFormation / SSM / Secrets Manager through
   `serverless.providers.aws.request`.

### Commands

```bash
# Bring the container up and provision resources (idempotent).
# Useful as a test suite's globalSetup hook.
npx sls localstack:up

# Reset: teardown & re-provision every resource. Combine with
# any invoke command to guarantee a clean slate.
npx sls invoke-bot --localstack --reset-localstack --function MyBot
npx sls localstack:up --reset-localstack

# Inspect: container + service health.
npx sls localstack:status

# Stop and remove the container (and all state).
npx sls localstack:teardown
```

### Troubleshooting

- **`docker: command not found`** — install Docker Desktop or colima.
- **S3 requests fail with `NoSuchBucket` or XML parsing errors** — our
  preload forces `forcePathStyle: true` for SDK v3 `S3Client`; if a
  handler constructs its own `S3Client({ forcePathStyle: false })` it
  will bypass this override (a warning is logged).
- **`Unresolved CloudFormation intrinsic` in logs** — the resource
  references an intrinsic we do not handle (e.g. a nested
  `Fn::ImportValue` to a stack unrelated to the Leo bus). The resource
  is skipped; add an explicit physical name, or seed a substitute into
  `custom.leo.localstack.seed`.
- **`@aws-crypto/client-node` KMS errors** — KMS is fully emulated by
  LocalStack. The key ARN is remapped; encrypted blobs are local only
  and are not portable to real AWS.
- **OpenSearch / Elasticsearch** — `@opensearch-project/opensearch` does
  not go through the AWS SDK, so it is not redirected. Mock the client
  inside the handler or point `ELASTIC_SEARCH_*_URL` at a local
  OpenSearch instance.
- **Stale `AWS_SESSION_TOKEN` from your shell** — cleared automatically
  by `config.injectEnv`.
