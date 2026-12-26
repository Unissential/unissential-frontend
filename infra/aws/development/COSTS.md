# Development monthly cost estimate

Estimate date: 2026-12-18. USD list-price model for `us-east-2` / Linux, no credits, no free-tier assumptions, no reserved pricing, no taxes, and no committed-use discount. This is an estimate, not an AWS quote; re-check the selected region and usage meters before approval.

## Assumptions

- One `t3.small` at `$0.0208/hour`; 30 GiB encrypted `gp3` at `$0.08/GiB-month`.
- One ephemeral public IPv4 at `$0.005/hour` only while the instance runs. No EIP, NAT gateway, interface endpoints, RDS, or paid DNS zone is included.
- T3 standard credit mode; no surplus CPU-credit fee. Standard mode uses earned credits and then limits CPU to baseline rather than billing surplus credits. The estimate assumes workload stays within credits or can tolerate baseline throttling.
- S3 Standard: 5 GiB images plus 5 GiB of current backup objects = 10 GiB-month at `$0.023/GiB-month`, plus about `$0.01` requests. Backups expire after 30 days; retained object versions and growth beyond the allowance cost extra.
- SES: 1,000 outbound messages at `$0.10/1,000`. SES SMTP credentials themselves have no per-secret AWS charge beyond Secrets Manager.
- Secrets Manager: three secrets at `$0.40/secret-month`; AWS-managed encryption key use is not separately itemized.
- The image-only role uses regional STS AssumeRole sessions; no separate STS request charge is modeled. Extra CPU, network, CloudTrail and logs from role usage are subject to the existing allowances and actual usage.
- CloudWatch: one custom memory metric (`$0.30`), three standard alarms (about `$0.30`), 0.5 GiB log ingestion (about `$0.25`), and 1 GiB retained logs (about `$0.03`): `$0.88` modeled.
- SNS: 20 email notifications; rounded to `$0.001`. Subscription must be confirmed.
- EventBridge Scheduler: 44 schedule invocations (22 weekday starts + 22 stops) plus Lambda execution: rounded to `$0.001`; no free-tier allowance is used in the model.
- Phase 1 keeps EC2 running until finalization or an authorized manual action; a prolonged bootstrap can exceed the 176-hour model. The two SSM associations and any related service charges are not separately modeled; confirm current Systems Manager pricing and account eligibility.
- Amplify Hosting: one 10-minute build (`$0.10`), 1 GiB stored build output (`$0.023`), and 2 GiB data served (`$0.30`): `$0.423`. This is a usage allowance, not a fixed fee.
- Internet data transfer out: 5 GiB from EC2 at an assumed `$0.09/GiB`: `$0.45`. This includes API/image response traffic; more egress scales linearly. Internet ingress is not charged in this estimate.
- Cloudflare DNS update requests are modeled at `$0` on an existing zone/plan; paid Cloudflare plan costs are excluded.

The SES and Amplify lines above are **historical modeling assumptions**, not verified current account charges. SES pricing depends on the account's current plan: for example, published Essentials outbound email pricing can differ from the Ã -la-carte assumption and some plans have monthly fees. Amplify SSR request and compute charges are not included in the simplified Hosting allowance. Confirm the actual SES plan, all applicable Amplify meters and current regional prices before approval; changing the plan is not authorized by this document.

The isolated 2-vCPU/2-GiB Ubuntu 24.04 capacity run passed the tested synthetic workload. This verification supports retaining `t3.small` as the proposed development instance size; it does not verify actual EC2 CPU-credit, disk, network or transfer charges. AWS account and budget values remain unverified from this local test.

## Itemized monthly scenarios

| Charge | Rate/assumption | 176 running hours | 220 running hours | 730 running hours |
|---|---:|---:|---:|---:|
| EC2 `t3.small` Linux | `$0.0208/hour` | `$3.66` | `$4.58` | `$15.18` |
| Standard-mode CPU surplus | No surplus billing; baseline throttling instead | `$0.00` | `$0.00` | `$0.00` |
| Persistent encrypted `gp3` root volume | 30 GiB Ã— `$0.08/GiB-month` | `$2.40` | `$2.40` | `$2.40` |
| Public IPv4 while running | `$0.005/hour` | `$0.88` | `$1.10` | `$3.65` |
| Private S3 images + backups | 10 GiB storage + requests | `$0.24` | `$0.24` | `$0.24` |
| SES email | 1,000 messages | `$0.10` | `$0.10` | `$0.10` |
| Secrets Manager | 3 secrets Ã— `$0.40/month` | `$1.20` | `$1.20` | `$1.20` |
| CloudWatch metrics, alarms, logs | Assumptions above | `$0.88` | `$0.88` | `$0.88` |
| SNS notifications | 20 email notices | `$0.001` | `$0.001` | `$0.001` |
| Scheduler + Lambda | 44 schedule invocations | `$0.001` | `$0.001` | `$0.001` |
| DNS update operations | Existing Cloudflare plan | `$0.00` | `$0.00` | `$0.00` |
| Amplify Hosting | One small build + 2 GiB served | `$0.42` | `$0.42` | `$0.42` |
| Data transfer | 5 GiB internet egress | `$0.45` | `$0.45` | `$0.45` |
| **Estimated total** |  | **`$10.23`** | **`$11.37`** | **`$24.53`** |

Rounded totals are sums before display rounding. The 176-hour case is below the `$15` target with the stated assumptions; 730 hours exceeds it. Larger S3 data, Amplify builds/serving, backups, logs, transfer, or other account workloads increase the bill.

## CPU-credit and budget controls

The launch template explicitly uses T3 **standard** credit mode. Once accrued credits are consumed, the instance is constrained to its CPU baseline and cannot continue bursting; no surplus-credit line is charged. If an owner changes it to Unlimited, sustained high-CPU work can incur surplus charges (current EC2 pricing lists `$0.05` per surplus vCPU-hour for Linux T3 family usage); at continuous 100% CPU on both vCPUs for 176 hours, a conservative upper illustration is about `1.6 vCPU Ã— 176 Ã— $0.05 = $14.08` above instance runtime, before credit-balance effects. Do not change the mode without updating the budget.

The `$15` AWS Budget sends account-wide actual-spend notifications at 80% and 100%; it is **not** a hard cap and will not stop an instance. The estimate does not include other account resources, taxes, support, or a separately billed Cloudflare plan. Alert delivery depends on confirming the SNS email subscription. Add a project/tag budget in the billing console if the account contains unrelated spend, and review AWS Cost Explorer weekly during initial use.

When stopped, EC2 compute and its ephemeral public IPv4 stop accruing, but the 30-GiB EBS volume, three Secrets Manager secrets, S3 objects/versions, CloudWatch log retention/alarms/metrics already emitted, and Amplify hosting/build/data usage continue to incur charges. Terminating the instance leaves its root EBS volume behind (`DeleteOnTermination: false`); that retained volume continues charging until deliberately reviewed and deleted by its owner.

## Public pricing references

- [EC2 On-Demand and T-instance CPU-credit pricing](https://aws.amazon.com/ec2/pricing/on-demand/) and [T3 CPU credit behavior](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/burstable-credits-baseline-concepts.html)
- [Amazon VPC public IPv4 pricing](https://aws.amazon.com/vpc/pricing/)
- [Amazon EBS pricing](https://aws.amazon.com/ebs/pricing/)
- [Amazon S3 pricing](https://aws.amazon.com/s3/pricing/)
- [Amazon SES pricing](https://aws.amazon.com/ses/pricing/)
- [Secrets Manager pricing](https://aws.amazon.com/secrets-manager/pricing/)
- [CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/)
- [SNS pricing](https://aws.amazon.com/sns/pricing/)
- [EventBridge pricing](https://aws.amazon.com/eventbridge/pricing/) and [Lambda pricing](https://aws.amazon.com/lambda/pricing/)
- [Amplify Hosting pricing](https://aws.amazon.com/amplify/pricing/)
- [Cloudflare DNS record API](https://developers.cloudflare.com/api/resources/dns/subresources/records/methods/edit/)
