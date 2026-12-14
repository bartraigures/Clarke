# Hosting the game on AWS

`site.yaml` is a CloudFormation template that sets up everything in one go:

- a private S3 bucket holding the built game;
- CloudFront in front of it (HTTPS, compression, a `*.cloudfront.net` address);
- CodePipeline and CodeBuild, which rebuild and publish the game on every push to the branch (`buildspec.yml`);
- a monthly cost alert by email.

Nothing is created until you run step 1. Deleting the stack (step 5) removes it all.

## What it costs (roughly, late 2026 prices)

| Part | Cost |
|---|---|
| S3 storage (about 0.5 GB) | about $0.01 a month |
| CloudFront downloads | free up to 1 TB and 10 million requests a month, then about $0.085/GB (North America, Europe) |
| CodeBuild | free for 100 build minutes a month on the small size; a build takes a few minutes |
| CodePipeline (V2) | free for 100 action minutes a month, then $0.002 a minute |
| CloudFront function (`/manual/` → `index.html`) | free for 2 million calls a month |
| Budget alert | free (first two budgets) |

A player downloads very roughly 100–300 MB (map tiles load as needed), so the free terabyte covers several thousand sessions a month. The budget alert emails you when the month's actual cost passes 80% of the limit, or the forecast passes it. CloudFront's flat-rate plans (late 2025) can cap the bill outright; check them in the CloudFront console if the game gets busy.

## Steps

You need the AWS CLI signed in to the account (`aws configure`, or `aws sso login`). Pick one region (for example `eu-west-2`) and use it throughout.

1. **Create the stack:**

   ```sh
   aws cloudformation deploy \
     --region eu-west-2 \
     --stack-name clarke-site \
     --template-file deploy/aws/site.yaml \
     --capabilities CAPABILITY_IAM \
     --parameter-overrides GitHubRepo=OWNER/REPO AlertEmail=you@example.com
   ```

   Optional parameters: `Branch` (default `main`), `MonthlyBudgetUSD` (default 5), `PriceClass` (default `PriceClass_100`, the cheapest), `BuildCompute` (default `BUILD_GENERAL1_SMALL`).

2. **Connect GitHub (once).** For pushes to start the pipeline, the connection must use the AWS Connector app's installation, not only your GitHub login:
   - install the app on the repository (https://github.com/apps/aws-connector-for-github, *Only select repositories*);
   - in the console, **in the stack's region**, *Developer Tools → Settings → Connections → Create connection → GitHub*, choose that app installation, *Connect*;
   - update the stack with `ConnectionArn=<that connection's ARN>` (repeat step 1 with the extra parameter). The stack's own connection is then removed.

   (Without `ConnectionArn` the stack makes a connection to approve under *Update pending connection*; that one fetches the code when the pipeline is started by hand, but may not see pushes.)

3. **Publish:** push to the branch, or run the pipeline once by hand (the first run fails while the connection is pending):

   ```sh
   aws codepipeline start-pipeline-execution --region eu-west-2 \
     --name "$(aws cloudformation describe-stack-resource --region eu-west-2 --stack-name clarke-site --logical-resource-id Pipeline --query StackResourceDetail.PhysicalResourceId --output text)"
   ```

4. **Find the address:**

   ```sh
   aws cloudformation describe-stacks --region eu-west-2 --stack-name clarke-site --query "Stacks[0].Outputs"
   ```

   `SiteURL` is the game. Confirm the budget's subscription email when it arrives.

5. **To remove it all:** empty the two buckets (`SiteBucketName`, `ArtifactBucketName` in the outputs), then

   ```sh
   aws s3 rm s3://SITE_BUCKET --recursive
   aws s3 rm s3://ARTIFACT_BUCKET --recursive
   aws cloudformation delete-stack --region eu-west-2 --stack-name clarke-site
   ```

## Notes

- The game builds with base `/` (`npm run build`), unlike the GitHub Pages build (`/<repo>/`).
- Cache: `assets/` (hashed names) one year; maps and data one day; HTML and the web manifest are re-checked every time. Each publish clears CloudFront's cache (`/*`, one path).
- If a build fails with `nodejs: 22` not offered by the build image, change `runtime-versions` in `buildspec.yml` to a version the image lists in the log.
- If the small build runs out of memory, update the stack with `BuildCompute=BUILD_GENERAL1_MEDIUM` (not in the free tier; about $0.01 a minute).
- A custom domain needs a certificate in `us-east-1` (ACM) and an alias on the distribution; not set up here.
