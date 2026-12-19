import { describe, expect, it } from 'vitest';
import { CODE_CORPUS } from '../../shared/test/fixtures/code-corpus.ts';
import { detectByRules } from '../src/code/detect.ts';

const TRUST_POLICY = `{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::123456789012:oidc-provider/oidc.eks.eu-west-1.amazonaws.com/id/EXAMPLED539D4633E53DE1B71EXAMPLE"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "oidc.eks.eu-west-1.amazonaws.com/id/EXAMPLED539D4633E53DE1B71EXAMPLE:sub": "system:serviceaccount:demo:token-broker"
        }
      }
    }
  ]
}`;

const EKS_PROMPT = `$ aws eks describe-cluster --name demo --query "cluster.identity.oidc.issuer" --output text
https://oidc.eks.eu-west-1.amazonaws.com/id/EXAMPLED539D4633E53DE1B71EXAMPLE`;

const GCLOUD = `gcloud iam workload-identity-pools create eks-pool --location=global
gcloud iam workload-identity-pools providers create-oidc eks-oidc \\
  --location=global --workload-identity-pool=eks-pool \\
  --issuer-uri="https://oidc.eks.eu-west-1.amazonaws.com/id/EXAMPLED539D4633E53DE1B71EXAMPLE"`;

const CURL = CODE_CORPUS.find((c) => c.startsWith('curl -X POST'))!;

describe('detectByRules', () => {
  it('JSON: it parses and starts with { or [', () => {
    expect(detectByRules('{"a": 1, "b": [true, null]}')).toBe('json');
    expect(detectByRules('\n  [1, 2, 3]\n')).toBe('json');
    // A trailing comma doesn't parse: not JSON by rule
    expect(detectByRules('{\n  "a": 1,\n  "b": 2,\n}')).toBeNull();
    // Parses, but isn't an object or array
    expect(detectByRules('"just a string"')).toBeNull();
    expect(detectByRules('42')).toBeNull();
  });

  it('a shebang names the language', () => {
    expect(detectByRules('#!/bin/bash\nset -euo pipefail\n')).toBe('shell');
    expect(detectByRules('#!/bin/sh\necho hi')).toBe('shell');
    expect(detectByRules('#!/usr/bin/env zsh\nprint -P "%F{green}ok"')).toBe('shell');
    expect(detectByRules('#!/usr/bin/env python3\nimport sys\n')).toBe('python');
    expect(detectByRules('#!/usr/bin/python\nprint(1)')).toBe('python');
    expect(detectByRules('#!/usr/bin/env node\nconsole.log(1)')).toBe('javascript');
    expect(detectByRules('#!/usr/bin/env -S node --no-warnings\nconsole.log(1)')).toBe('javascript');
    expect(detectByRules('#!/usr/bin/env pwsh\nWrite-Host "hi"')).toBe('powershell');
    // An interpreter the app has no language for, and #! further down, name nothing
    expect(detectByRules('#!/usr/bin/perl\nprint "hi\\n";')).toBeNull();
    expect(detectByRules('print("hi")\n#!/bin/bash')).toBeNull();
  });

  it('Dockerfile: FROM on the first instruction line', () => {
    expect(detectByRules('FROM node:22-alpine\nWORKDIR /app\nCOPY . .\nRUN npm ci')).toBe('dockerfile');
    expect(detectByRules('# syntax=docker/dockerfile:1\n\nFROM golang:1.23 AS build\nRUN go build ./...')).toBe('dockerfile');
    // FROM on a later line is not a Dockerfile (SQL, here)
    expect(detectByRules('SELECT id, name\nFROM users\nWHERE active')).toBeNull();
    expect(detectByRules('FROMAGE is cheese\nand more')).toBeNull();
  });

  it('Terraform: resource, variable, provider or module blocks at a line start', () => {
    expect(detectByRules('resource "aws_s3_bucket" "logs" {\n  bucket = "logs"\n}')).toBe('hcl');
    expect(detectByRules('# inputs\nvariable "region" {\n  default = "eu-west-1"\n}')).toBe('hcl');
    expect(detectByRules('provider "google" {\n  project = var.project\n}')).toBe('hcl');
    expect(detectByRules('locals {}\nmodule "vpc" {\n  source = "./vpc"\n}')).toBe('hcl');
    // Not at a line start
    expect(detectByRules('The resource "aws_s3_bucket" holds the logs.')).toBeNull();
    expect(detectByRules('resources "x" are counted')).toBeNull();
  });

  it('XML: a leading <?xml or <tag', () => {
    expect(detectByRules('<?xml version="1.0"?>\n<root/>')).toBe('xml');
    expect(detectByRules('  <svg viewBox="0 0 10 10"><path d="M0 0"/></svg>')).toBe('xml');
    expect(detectByRules('<div class="x">\n  <p>hi</p>\n</div>')).toBe('xml');
    // Not leading, or not a tag
    expect(detectByRules('Wrap it in <b>bold</b> please')).toBeNull();
    expect(detectByRules('< 5 items left\nand <3 for you')).toBeNull();
  });

  it('YAML: a --- line plus key: value lines', () => {
    expect(detectByRules('---\napiVersion: v1\nkind: ServiceAccount\nmetadata:\n  name: token-broker')).toBe('yaml');
    expect(detectByRules('name: one\n---\nname: two')).toBe('yaml');
    // key: value lines with no --- line, and a --- line with no key: value lines
    expect(detectByRules('apiVersion: v1\nkind: Pod')).toBeNull();
    expect(detectByRules('Heading\n---\nSome text under it.')).toBeNull();
  });

  it('Shell: a line starting with "$ " or a common command', () => {
    for (const command of ['kubectl get pods -A', 'aws s3 ls', 'gcloud auth list', 'curl -sS localhost', 'docker ps', 'git status', 'helm list -A', 'az account show', '$ ls -la']) {
      expect(detectByRules(`# then\n${command}`), command).toBe('shell');
    }
    // A dollar amount isn't a prompt; a command word inside a sentence or without its space isn't a command
    expect(detectByRules('It costs $5 today\nand $10 tomorrow')).toBeNull();
    expect(detectByRules('Use docker for this\nand git for that')).toBeNull();
    expect(detectByRules('Docker is great\nGit too')).toBeNull();
    expect(detectByRules('kubectl\ngit')).toBeNull();
  });

  it('the rules apply in order', () => {
    // JSON before shell: a JSON array of command strings
    expect(detectByRules('["git status", "docker ps"]')).toBe('json');
    // A shebang before the shell commands it runs
    expect(detectByRules('#!/usr/bin/env python3\n$ python3 run.py')).toBe('python');
    // A Dockerfile with a continued line that starts with curl
    expect(detectByRules('FROM alpine\nRUN apk add curl && \\\n    curl -sSL https://example.test/setup.sh | sh\n')).toBe('dockerfile');
    // YAML before shell: a workflow whose steps run commands
    expect(detectByRules('---\nname: build\nrun: |\n  git fetch\n')).toBe('yaml');
  });

  it('the reference snippets', () => {
    expect(detectByRules(EKS_PROMPT)).toBe('shell');
    expect(detectByRules(TRUST_POLICY)).toBe('json');
    expect(detectByRules(CURL)).toBe('shell');
    expect(detectByRules(GCLOUD)).toBe('shell');
    // With CRLF line breaks, as a Windows clipboard has them
    expect(detectByRules(GCLOUD.replace(/\n/g, '\r\n'))).toBe('shell');
    expect(detectByRules(TRUST_POLICY.replace(/\n/g, '\r\n'))).toBe('json');
  });

  it('plain prose and empty text name nothing', () => {
    expect(detectByRules('')).toBeNull();
    expect(detectByRules('   \n\t\n')).toBeNull();
    expect(detectByRules('Pool audience must be the full provider URL.\nRegion is eu-west-1.')).toBeNull();
  });
});
