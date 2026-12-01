#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { GradedReadersCdnStack } from "../lib/graded-readers-cdn-stack";

const app = new cdk.App();
new GradedReadersCdnStack(app, "GradedReadersCdn", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? "us-east-1",
  },
  description: "Graded Readers content CDN (S3 + CloudFront)",
});
