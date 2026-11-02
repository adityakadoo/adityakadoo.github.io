---
title: PL Concepts and Design
date: 2026-09-15T11:00:00+05:30
draft: false
math: true
tags: [programming-languages]
description: "Self study notes from R. Harper's PFPL"
toc: true
footer: true
---

## Resources

- ### [Robert Harper's PFPL book](https://www.di.univr.it/documenti/OccorrenzaIns/matdid/matdid619729.pdf)

## Judgement and Rules

### Syntatic objects

#### Abstract Syntax Trees

ASTs are formed from certain variables and operators. All ASTs have belong to kinds called "sort".

**ASTs of a single sort $\text{EXP}$**
: Trees defined such that,
- Leaves are variables of sort $\text{EXP}$
- Nodes are operators of sort $\text{EXP}$ with certain arity (nullary, unary, binary).
For example,
: AST of sort $\text{EXP}$ `2+(3*x)` is $\text{plus}(\text{num}[2],\text{times}(\text{num}[3],x))$

**Structural Induction**
: To prove a property $P(a) \forall$ ASTs of sort $\text{EXP}$
- Prove $P(x) \forall$ variables $x$ of sort $\text{EXP}$
- Prove $P(o(s_1,s_2,\dots,s_n))$ if $P(s_1),\dots,P(s_n)$ is assumed to hold, $\forall$ operators $o$ of sort $\text{EXP}$

**ASTs of multiple sorts** ($A[X]$)
: - $S$ : finite set of sorts
- $\{O_s\}_{s\in S}$ : sort-indexed family of operators $o$ with arity $\text{ar}(o) = (s_1,s_2,\dots,s_n)$ and sort $s$
- $\{X_s\}_{s\in S}$ : sort-indexed family of variables $x$ of sort $s$
- $A[X] = \{A[X]_s\}_{s\in S}$ : Family of ASTs defined $\forall s\in S$ as,
    - $x\in X_s\implies x\in A[X]_s$
    - $o\in O_s,\ \forall 1\le i\le n, a_i\in A[X]_{s_i} \implies o(a_1,\dots,a_n)\in A[X]_s$

**Structural Induction on generic ASTs**
: To prove $P(a) \forall a\in A[X]$
- Prove $P_s(x)$ holds $\forall x\in X_s, \forall s\in S$
- Prove $P_s(o(a_1,\dots,a_n))$ given $P_{s_1}(a_1),\dots,P_{s_n}(a_n)$ all hold $\forall o\in O_s, \forall s\in S$

**Adjoining** ($[X,x]$)
: For a sort indexed family of variables $X$ and a variable $x$ of sort $s$ such that $x\notin X$, then $[X,x]$ is the family of sets $Y$ such that $Y_s = X_s\cup\{x\}$ and $Y_{s'}=X_{s'},$ $\forall s'\ne s$.

**Substitution of ASTs** ($[b/x]a$)
: If $x$ is of sort $s$ and $a\in A[X,x]_{s'}$ and $b\in A[X]_s$ then $[b/x]a\in A[X]_{s'}$ is defined as,
- $[b/x]x=b$
- $[b/x]y=y,\ \ \ \forall y\in X, y\ne x$
- $[b/x]o(a_1,\dots,a_n) = o([b/x]a_1,\dots,[b/x]a_n)$

Here $a$ is called the *target* and $x$ is called the *subject* of the substitution.

> Theorem : If $a\in A[X,x]$ then $\forall b\in A[X],\ \ \ \exists c\in A[X]$ such that $[b/x]a=c$ and $c$ is unique

#### Abstract Binding Trees

**ABTs of sort $\text{EXP}$** ($\text{Let}(\text{EXP}, (\text{EXP})\text{EXP})$)
: Can be defined as,
- First arg is of sort $\text{EXP}$ and binds no variables
- Second arg is of sort $\text{EXP}$ and binds one variable of sort $\text{EXP}$

**Bound variables** ($x_1,\dots,x_n . a$) or ($\vec{x}.a$)
: Sequence of variables bound within an ABT

**ABTs of multiple sorts** $B[X]$
: $B[X]$ is sort-indexed family of ABTs is defined as,
- If $x\in X_s$ then $x\in B[X]_s$
- If $\text{ar}(o) = ((\vec{s_1})s_1,\dots,(\vec{s_n})s_n)$ and $\forall 1\le i\le n,\ \forall \pi_i:\vec{x_i}\leftrightarrow\vec{x_{i'}}$ where $\vec{x_{i'}}\not\in X$, $\pi_i.a\in B[X,\vec{x_{i'}}]_{s_i}$, then $o(\vec{x_1}.a_1,\dots,\vec{x_n}.a_n)\in B[X]_s$

**Structural Induction modulo Renaming**
: To prove $P[X](a)$ holds $\forall a\in B[X]$,
- Prove $x\in X_s\implies P[X]_s(x)$
- Prove $\forall 1\le i\le n, P[X,\vec{x_i}]_{s_i}(\pi_i.a_i), \forall \pi_i:\vec{x_i}\leftrightarrow \vec{x_i'} \implies P[X]_s(o(\vec{x_1}.a,\dots,\vec{x_n}.a_n))$

**Free variables** ($x\in a$)
: Where $a\in B[X,x]$ and $x$ occurs free in $a$ when it takes the forms,
- $x\in x$
- $x\not\in y,\forall y\ne x$
- $x\in o(\vec{x_1}.a_1,\dots,\vec{x_n}.a_n)$ if, $\exists 1\le i\le n$ such that $\forall\pi:\vec{x_i}\leftrightarrow\vec{x_i'}$ we have $x\in \pi.a_i$

**$\alpha$-Equivalence** ($a=_\alpha b$)
: Identical upto the choice of bound variables
- $x=_\alpha x$
- $o(\vec{x}_1.a_1,\dots,\vec{x}_n.a_n)=_\alpha o(\vec{x_i'}.a_1',\dots,\vec{x_n'}.a_n')$ if $\forall 1\le i\le n, \pi_i.a_i=_\alpha\pi_i'.a_i',\forall\pi_i:\vec{x_i}\leftrightarrow\vec{z_i}$ and $\pi_i':\vec{x_i'}\leftrightarrow\vec{z_i}$

Here $a$ and $b$ are called *$\alpha$-variants* of each other.

**Substitutions of ABTs** ($[b/x]a$)
: - $[b/x]x=b$
- $[b/x]y=y$ if $x\ne y$
- $[b/x]o(\vec{x_1}.a_1,\dots,\vec{x_n}.a_n) = o(\vec{x_1'}.a_1',\dots,\vec{x_n'}.a_n')$ where $\forall 1\le i\le n, required \vec{x_i}\not\in b$, set $a_i'=[b/x]a_i$ if $x\not\in \vec{x_i}$ and $a_i'=a_i$ otherwise. If $\exists 1\le i\le n, \vec{x_i}\in b$ then rename bound variable of $a_i$ with fresh variables and substitute into an $\alpha$-variant of $a_i$.

### Inductive Definitions

#### Inference Rules

**Judgement** (J)
: A property, a relation or an assertion with flexible syntax

**Inference Rules**
: Can be written as,
$$
    \frac{J_1,\dots,J_k}{J}
$$
$J_i$ are sufficients conditions combined for the conclusion $J$. If $k=0$ then $J$ is an *axiom* otherwise it is a *proper rule*.
For example,
$$
    \frac{}{\text{zero nat}}\ \ \ 
    \frac{a\text{ nat}}{\text{succ}(a\text{ nat})}
$$
$$
    \frac{}{\text{empty tree}}\ \ \ 
    \frac{a_1\text{ tree}\ \ \ a_2\text{ tree}}{\text{node}(a_1,a_2)\text{ tree}}
$$

**Rule Induction** $P(J)$
: $P$ holds for judgement $J$ w.r.t. above inference rule iff $P(J)$ holds whenever $P(J_1),\dots,P(J_k)$ hold. Here $P(J_i)$ are called the *inductive hypothesis* and $P(J)$ is called the *inductive conclusion*. Examples include Mathematical induction and Tree induction over above defined natural numbers and binary trees.

**Simultaneous Induction**
: For example,
$$
\frac{}{\text{zero even}}\ \ \ \frac{a\text{ odd}}{\text{succ}(a)\text{ even}}\ \ \ \frac{a\text{ even}}{\text{succ}(a)\text{ odd}}
$$

**Functions as Rules**
: For example, 
$$
    \frac{\text{nat }b}{\text{sum}(\text{zero},b,b)}\ \ \ \frac{\text{sum}(a,b,c)}{\text{sum}(\text{succ}(a),b,\text{succ}(c))}
$$

#### Hypothetical Judgements

For finite collection of Judgements $\Gamma={J_1,\dots,J_k}$ and a set of inference rules $R$ following definitions are valid.

**Derivability** ($\Gamma\vdash_RJ$)
: $J$ can be *concluded* using the rules $R$ and *hypotheses* in $\Gamma$.

> Derivability is **reflexive** : $\Gamma,J\vdash_RJ$

> Derivability is **weakening** : $\Gamma\vdash_RJ\implies\Gamma,K\vdash_RJ$

> Derivability is **transitive** : $\Gamma,K\vdash_RJ\ \And\ \Gamma\vdash_RK\implies\Gamma\vdash_RJ$

**Admissibility** ($\Gamma\vDash_RJ$)
: $\vdash_R\Gamma\implies\vdash_RJ$

> Theorem : $\Gamma\vdash_RJ\implies\Gamma\vDash_RJ$

> Admissibility is **reflexive** : $\Gamma,J\vDash_RJ$

> Admissibility is **weakening** : $\Gamma\vDash_RJ\implies\Gamma,K\vDash_RJ$

> Admissibility is **transitive** : $\Gamma,K\vDash_RJ\ \And\ \Gamma\vDash_RK\implies\Gamma\vDash_RJ$

> Theorem : Admissibility judgement enjoys structural properties of entailment.

**Hypothetical Inductive Definitions**
: Written as,
$$
    \frac{\Gamma\Gamma_1\vdash J_1\dots\Gamma\Gamma_n\vdash J_n}{\Gamma\vdash J}
$$

In most cases a rule is stated for *all* choices of global context, in which case it is said to be *uniform*. A uniform rule may be given in the *implicit* form
$$
    \frac{\Gamma_1\vdash J_1\dots\Gamma_n\vdash J_n}{J}
$$
where the global hypothesis $\Gamma$ is made explicit.

#### Global Judgements

**Generic Derivability Judgement**
: Judgements defined over variable domains as
$$
    \vec{x}\ |\ \Gamma\vdash_R^X J \iff \forall\pi:\vec{x}\leftrightarrow\vec{x}', \pi\Gamma\vdash_R^{X,\vec{x}'}\pi.J
$$

> Generic derivability is **proliferating** : $\vec{x}|\Gamma\vdash_R^XJ\implies\vec{x},x|\Gamma\vdash_R^XJ$

> Generic derivability follows **renaming** : $\vec{x},x|\Gamma\vdash_R^XJ\implies\vec{x},x'|[x\leftrightarrow x'].\Gamma\vdash_R^X[x\leftrightarrow x']J,\forall x'\not\in X,\vec{x}$

> Generic derivability follows **substitution** : $\vec{x},x|\Gamma\vdash_R^XJ\ \And\ a\in B[X,\vec{x}]\implies\vec{x}|[a/x]\Gamma\vdash_R^X[a/x]J$

**Generic Inductive Defnitions**
: Written as,
$$
    \frac{\vec{x}\vec{x}_1|\Gamma\Gamma_1\vdash J_1\dots\vec{x}\vec{x}_n|\Gamma\Gamma_n\vdash J_n}{\vec{x}|\Gamma\vdash J}
$$
with implicit form as
$$
    \frac{\vec{x}_1|\Gamma_1\vdash J_1\dots\vec{x}_n|\Gamma_n\vdash J_n}{J}
$$

## Statics and Dynamics

### Statics

**Syntax**
: We define a new language $L\{\text{num str}\}$ with the following syntax,
```
    Sort Typ Exp
    Typ t ::= num str           # numbers and strings
    Exp e ::= x num[n] str[s]   # variable and values
          plus(e1,e2)           # e1+e2 
          times(e1,e2)          # e1*e2
          cat(e1,e2)            # e1^e2
          len(e)                # |e|
          let(e1,x.e2)          # let x be e1 in e2
```

**Type System** ($\vec{x}|\Gamma\vdash e:t$)
: Types infered for all expression from the syntax where
- $\vec{x}$ : finite set of variable used
- $\Gamma$ : typing context with hypotheses like $x:t,\ \exists x\in X$
- $x\not\in\text{dom}(\Gamma)$ : No assumption like $x:t\in\Gamma$ i.e. $x$ is fresh

**Static Rules** of $L\{\text{num str}\}$
$$
    \frac{}{\Gamma,x:t\vdash x:t}\ \ \ 
    \frac{}{\Gamma\vdash\text{str}[s]:\text{str}}\ \ \ 
    \frac{}{\Gamma\vdash\text{num}[n]:\text{num}}
$$
$$
    \frac{\Gamma\vdash e_1:\text{num}\ \ \ \Gamma\vdash e_2:\text{num}}{\Gamma\vdash\text{plus}(e_1,e_2):\text{num}}\ \ \ 
    \frac{\Gamma\vdash e:\text{str}}{\Gamma\vdash\text{len}(e):\text{num}}
$$
$$
    \frac{\Gamma\vdash e_1:t_1\ \ \ \Gamma,x:t_1\vdash e_2:t_2}{\Gamma\vdash\text{let}(e_1,x.e_2):t_2}
$$

> **Unicity** of Typing : $\forall \Gamma, e, \exists!t,\ \Gamma\vdash e:t$

> **Inversion** of Typing : $e=\text{plus}(e_1,e_2)\implies \Gamma\vdash e,e_1,e_2 : \text{num}$

> **Weaking** : $\Gamma\vdash e':t'\implies\Gamma,x:t\vdash e':t'\ \ \ \forall x\not\in\text{dom}(\Gamma)$

> **Substitution** : $\Gamma,x:t\vdash e':t'$ and $\Gamma\vdash e:t\implies\Gamma\vdash[e/x]e':t'$

> **Decomposition** (converse of Substitution) : $\Gamma\vdash[e/x]e':t'\implies\forall t,\Gamma\vdash e:t$ and $\Gamma,x:t\vdash e':t'$

### Dynamics

#### Structural Dynamics

**Transition System**
: Specified by following 4 forms of judgement
- $s \text{ state}$
- $s \text{ final}$
- $s \text{ initial}$
- $s\mapsto s'$

> $s\text{ stuck}$ : $\not\exists s', s\mapsto s'$

> final states are supposed to be stuck

> Transition System is **deterministic** $\iff\forall s\exists! s', s\mapsto s'$ 

> **Transition Sequence** $(s_0,\dots,s_n)$ : $s\text{ initial}$ and $s_i\mapsto s_{i+1}\forall 1\le i\le n$
> - **Maximal** : $\not\exists s, s_n\mapsto s$
> - **Complete** : maximal and $s_n\text{ final}$

**Iteration** ($s\mapsto^* s'$)
: Can be defined with rules,
$$
    \frac{}{s\mapsto^*s}\ \ \ \frac{s\mapsto s'\ \ \ s'\mapsto^*s''}{s\mapsto^* s''}
$$

**n-times Iterated transition** ($s\mapsto^n s'$)
: Can be defined with rules,
$$
    \frac{}{s\mapsto^0s}\ \ \ \frac{s\mapsto s'\ \ \ s'\mapsto^ns''}{s\mapsto^{n+1} s''}
$$

> **Theorem** : $\forall s,s', s\mapsto^*s' \iff \exists k\ge0,s\mapsto^ks'$

**Structural Dynamics** of $L\{\text{num str}\}$
: All exp are initial and closed values are final i.e.,
$$
    \frac{}{\text{num}[n]\text{ val}}\ \ \ \frac{}{\text{str}[s]\text{ val}}
$$
Transition judgements $e\mapsto e'$ are of the form,
$$
    \frac{n_1+n_2=n\text{ nat}}{\text{plus}(\text{num}[n_1],\text{num}[n_2])\mapsto\text{num}[n]}\ \ \ 
    \frac{e_1\mapsto e'}{\text{plus}(e_1,e_2)\mapsto\text{plus}(e_1',e_2)}\ \ \ 
    \frac{e_1\text{ val}\ \ \ e_2\mapsto e_2'}{\text{plus}(e_1,e_2)\mapsto\text{plus}(e_1,e_2')}
$$
$$
    \left[\frac{e_1\mapsto e_1'}{\text{let}(e_1,x.e_2)\mapsto\text{let}(e_1',x.e_2)}\right]\ \ \ 
    \frac{e_1\text{ val}}{\text{let}(e_1,x.e_2)\mapsto[e_1/x]e_2}
$$

> **Finality of Values** : $\not\exists e, e\text{ val}$ and $\exists e', e\mapsto e'$

> **Determinacy** : $e\mapsto e'$ and $e\mapsto e''$ then $e'$ and $e''$ are $\alpha$-equivalent

#### Contextual Dynamics

**Rules of eval context** of $L\{\text{num str}\}$
: Defined as following for $\text{plus}$,
$$
    \frac{}{\circ\text{ ectxt}}\ \ \ 
    \frac{\mathcal{E}_1\text{ ectxt}}{\text{plus}(\mathcal{E}_1,e_2)\text{ ectxt}}\ \ \ 
    \frac{e_1\text{ val}\ \ \ \mathcal{E}_2\text{ ectxt}}{\text{plus}(e_1,\mathcal{E}_2)\text{ ectxt}}
$$

**$e'=\mathcal{E}\{e\}$ judgement**
: Defined as $e'$ filling the hole in the evaluation context $\mathcal{E}$ with the expression $e$. Then CD for $L\{\text{num str}\}$ can be defined with one rule as,
$$
    \frac{e=\mathcal{E}\{e_0\}\ \ \ e_0\mapsto e_0'\ \ \ e'=\mathcal{E}\{e_o'\}}{e\mapsto e'}
$$

> **Theorem** : $e\mapsto_s e' \iff e\mapsto_c e'$

#### Equational Dynamics

**Definitional/Computational/Symbolic Equivalence** ($\Gamma\vdash e\equiv e':t$)
: It says that $\Gamma\vdash e:t$ and $\Gamma\vdash e':t$ i.e. $e$ and $e'$ are definitionally equivalent expressions of type $t$. $e$ and $e'$ can be derived from each other from elemtary computational rules then they are following definitional equivalence. For example, $x^2+2x+1$ and $(x+1)^2$.

**Def Equality** of expressions in $L\{\text{num str}\}$
: Inductively defined with by-name interpretation of $\text{let}$ by rules similar to the following,
$$
    \frac{}{\Gamma\vdash e\equiv e:t}\ \ \ 
    \frac{\Gamma\vdash e'\equiv e:t}{\Gamma\vdash e\equiv e':t}\ \ \ 
    \frac{\Gamma\vdash e\equiv e':t\ \ \ \Gamma\vdash e'\equiv e'':t}{\Gamma\vdash e\equiv e'':t}
$$
$$
    \frac{\Gamma\vdash e_1\equiv e_1':\text{str}\ \ \ \Gamma\vdash e_2\equiv e_2':\text{str}}{\Gamma\vdash \text{cat}(e_1,e_2)\equiv \text{cat}(e_1',e_2'):\text{str}}\ \ \ 
    \frac{s_1\smallfrown s_2 = s\text{ str}}{\Gamma\vdash \text{cat}(\text{str}[s_1],\text{str}[s_2])\equiv \text{str}[s]:\text{str}}
$$
$$
    \frac{\Gamma\vdash e_1\equiv e_1':t_1\ \ \ \Gamma,x:t_1\vdash e_2\equiv e_2':t_2}{\Gamma\vdash \text{let}(e_1,x.e_2)\equiv \text{let}(e_1',x.e_2'):t_2}\ \ \ 
    \frac{}{\Gamma\vdash \text{let}(e_1,x.e_2)\equiv[e_1/x]e_2:t}
$$

> Definitional equality is rather weak in that many equivalences that we might intuitively think are true are not derivable from above rules. A prototypical example is the putative equivalence is,
> $$
>   x:\text{num},y:\text{num}\vdash x_1+x_2\equiv x_2+x_1:\text{num}
> $$
> which, intuitively, expresses the commutativity of addition. Although we shall not prove this here, this equivalence is not derivable from above rules. And yet we may derive all of its closed instances,
> $$
>   n_1+n_2\equiv n_2+n_1:\text{num}
> $$
> where $n_1\text{ nat}$ and $n_2\text{ nat}$ are particular numbers.
> The “gap” between a general law and all of its instances may be filled by enriching the notion of equivalence to include a principle of proof by mathematical induction. Such a notion of equivalence is sometimes called **semantic equivalence**, because it expresses relationships that hold by virtue of the dynamics of the expressions involved.

> **Theorem** : $e\equiv e':t \iff\exists e_0\text{ val}, e\mapsto^* e_0$ and $e'\mapsto e_0$.

#### Type Safety

**Type Safety**
: Can be stated as follow,
1. *Preservation* : $e:t$ and $e\mapsto e'\implies e':t$
2. *Progress* : $e:t\implies e\text{ val}$ or $\exists e', e\mapsto e'$

> Both preservation and progress can be proved as theorems for $L\{\text{num str}\}$ and hence it follows Type Safety.

> **Canonical forms lemma** for $L\{\text{num str}\}$ : Useful to prove progress part of type safety. If $e\text{ val}$ and $e:t$ then
> 1. $t=\text{num}\implies e=\text{num}[n], \exists$ number $n$
> 2. $t=\text{str}\implies e=\text{str}[s], \exists$ string $s$

#### Evaluation Dynamics

**Evaluation Judgement** for $L\{\text{num str}\}$ ($e\Downarrow v$)
: For an expression $e$ and value $v$ it can be defined inductively as,
$$
    \frac{}{\text{num}[n]\Downarrow\text{num}[n]}\ \ \ 
    \frac{}{\text{str}[s]\Downarrow\text{str}[s]}
$$
$$
    \frac{e\Downarrow str[s]\ \ \ |s|=n\text{ nat}}{\text{len}(e)\Downarrow\text{num}[n]}\ \ \ 
    \frac{[e_1/x]e_2\Downarrow v_2}{\text{let}(e_1,x.e_2)\Downarrow v_2}
$$
This is by-name interpretation of let.

> **Lemma** : $e\Downarrow v\implies v\text{ val}$

> **Theorem** : For all closed expressions $e$ and values $v$, $e\mapsto^*v\iff e\Downarrow v$

> **Lemma** : $e\Downarrow v\implies e\mapsto^* v$

> **Lemma** : $e\mapsto e', e'\Downarrow v\implies e\Downarrow v$

#### Cost Dynamics

**Cost Evaluation Judgement** for $L\{\text{num str}\}$ ($e\Downarrow^kv$)
: For an expression $e$ and value $v$ it can be defined inductively as,
$$
    \frac{}{\text{num}[n]\Downarrow^0\text{num}[n]}\ \ \ 
    \frac{}{\text{str}[s]\Downarrow^0\text{str}[s]}
$$
$$
    \frac{e_1\Downarrow^{k_1}\text{num}[n_1]\ \ \ e_2\Downarrow^{k_2}\text{num}[n_2]}{\text{times}(e_1,e_2)\Downarrow^{k_1+k_2+1}\text{num}[n_1+n_2]}\ \ \ 
    \frac{e_1\Downarrow^{k_1} v_1\ \ \ [v_1/x]e_2\Downarrow^{k_2} v_2}{\text{let}(e_1,x.e_2)\Downarrow^{k_1+k_2+1} v_2}
$$
This is by-value interpretation of let.

> **Theorem** : For any closed expression $e$ and closed value $v$ of same type, $e\Downarrow^kv\iff e\mapsto^kv$

## Function Types

### First Order Functions

#### $L\{\text{num str fun}\}$

$$
    L\{\text{num str}\}\Rightarrow L\{\text{num str fun}\}
$$

**Syntax** for $L\{\text{num str fun}\}$
: Extra type `fun` defined on top of $L\{\text{num str}\}$ as,
```
    Typ t ::= fun                       # function type
    Exp e ::= call[f][e]                # f(e)
              fun[t1, t2](x.e2, f.e1)   # def f(x:t1):t2 = [e1/x]e2
```

**Type System** for $L\{\text{num str fun}\}$
: New function type specification is added to $\Gamma$,
- $e:t$ : Same as before
- $f(t_1):t_2$ : $\text{fun }f$ from $t_1$ to $t_2$
Here $f(t_1):t_2$ is also called *function header*. $t_1$ is the *domain* and $t_2$ is the *range* of $f$.

**Statics** for $L\{\text{num str fun}\}$
: Additional rules,
$$
    \frac{\Gamma,x_1:t_1\vdash e_2:t_2\ \ \ \Gamma,f(t_1):t_2\vdash e_1:t_1}{\Gamma\vdash\text{fun}[t_1,t_2](x_1.e_2,f.e_1):t_2}\ \ \ 
    \frac{\Gamma\vdash f(t_1):t_2\ \ \ \Gamma\vdash e_1:t_1}{\Gamma\vdash\text{call}[f](e_1):t_2}
$$

#### Function Substitution

**Function Substitution** ($\llbracket x.e/f\rrbracket e'$)
: Defined by induction on the structure similar to the definition of ordinary substitution. Can be definied as a rule for $\text{call}[f](e)$ expressions as,
$$
    \frac{}{\llbracket x.e/f\rrbracket\text{call}[f](e')=\text{let}(\llbracket x.e/f\rrbracket e', x.e)}
$$

> **Lemma** : $\Gamma,f(t_1):t_2\vdash e:t$ and $\Gamma,x_1:t_1\vdash e_2:t_2\implies \Gamma\vdash\llbracket x_1.e_2/f\rrbracket e:t$

**Dynamics** for $L\{\text{num str fun}\}$
: Only one rule needed for definitions. Calls are taken care of by function substitution rule.
$$
    \frac{}{\text{fun}[t_1,t_2](x_1.e_2,f.e_1)\mapsto\llbracket x_1.e_2/f\rrbracket e_1}
$$

### Higher Order Functions

#### $L\{\text{num str}\to\}$

$$
    L\{\text{num str}\}\Rightarrow L\{\text{num str}\to\}
$$

**Syntax** for $L\{\text{num str}\to\}$
: Extra type `arr` defined on top of $L\{\text{num str}\}$ as,
```
    Typ t ::= arr(t1, t2)   # t1 -> t2
    Exp e ::= lam[t](x.e)   # lambda(x:t)e
              ap(e1,e2)     # e1(e2)
```
Here $\text{lam}[t_1](x.e)$ is the *$\lambda$-abstraction* and $\text{ap}(e_1,e_2)$ is the *application* of a function. These are the *intro* and *elim* forms for the function type $\text{arr}(t1,t2)$ or $t_1\to t_2$.

**Statics** for $L\{\text{num str}\to\}$
: Additional rules,
$$
    \frac{\Gamma,x:t_1\vdash e:t_2}{\Gamma\vdash\text{lam}[t_1](x,e):\text{arr}(t_1,t_2)}\ \ \ 
    \frac{\Gamma\vdash e_1:\text{arr}(t_2,t)\ \ \ \Gamma\vdash e_2:t_2}{\Gamma\vdash\text{ap}(e_1,e_2):t}
$$

> **Inversion Lemma** : Suupose $\Gamma\vdash e:t$,
> - $e=\text{lam}[t_1](x.e_2)\implies t=\text{arr}(t_1,t_2)$ and $\Gamma,x:t_1\vdash e_2:t_2$
> - $e=\text{ap}(e_1,e_2)\implies\exists t_2,\Gamma\vdash e_1:\text{arr}(t_2,t)$ and $\Gamma\vdash e_2:t_2$

> **Substitution Lemma** : $\Gamma,x:t\vdash e':t'$ and $\Gamma\vdash e:t\implies\Gamma\vdash[e/x]e':t'$

**Dynamics** for $L\{\text{num str}\to\}$
: Extend from dynamics of $L\{\text{num str}\}$ with,
$$
    \frac{e_1\mapsto e_1'}{\text{ap}(e_1,e_2)\mapsto\text{ap}(e_1',e_2)}\ \ \ 
    \left[\frac{e_1\text{ val}\ \ \ e_2\mapsto e_2'}{\text{ap}(e_1,e_2)\mapsto\text{ap}(e_1,e_2')}\right]
$$
$$
    \frac{}{\text{lam}[t](x.e)\text{ val}}\ \ \ 
    \frac{[e_2\text{ val}]}{\text{ap}(\text{lam}[t_2](x.e_1),e_2)\mapsto[e_2/x]e_1}
$$
Here the bracketed rule and premise are to be included for a *call-by-value* interpretation of function application, and excluded for a *call-by-name* interpretation. 

> **Theorem** : Preservation and progress hold for $L\{\text{num str}\to\}$. Thus it follows Type Safety also.

> **Cannonical Forms theorem** : $e:\text{arr}(t_1,t_2)$ and $e\text{ val}\implies\exists x,e_2, e=\lambda(x:t_1)e_2$ and $x:t_1\vdash e_2:t_2$

**Evaluation Judgement** ($\Downarrow$)
: Can be defined inductively with,
$$
    \frac{}{\text{lam}[t](x.e)\Downarrow\text{lam}[t](x.e)}\ \ \ 
    \frac{e_1\Downarrow\text{lam}[t](x.e)\ \ \ [e_2/x]e\Downarrow v}{\text{ap}(e_1,e_2)\Downarrow v}
$$

> **Theorem** : $e\Downarrow v\iff e\mapsto^*v$ and $v\text{ val}$

**Definitional Equality Judgement** ($\equiv$)
: For *call-by-name* dynamics it can be defined as follows,
$$
    \frac{}{\Gamma\vdash\text{ap}(\text{lam}[t](x.e_2),e_1)\equiv[e_1/x]e_2:t_2}\ \ \ 
    \frac{\Gamma\vdash e_1\equiv e_1':t_2\to t\ \ \ \Gamma\vdash e_2\equiv e_2':t_2}{\Gamma\vdash\text{ap}(e_1,e_2)\equiv\text{ap}(e_1',e_2'):t}\ \ \ 
    \frac{\Gamma,x:t_1\vdash e_2\equiv e_2':t_2}{\Gamma\vdash\text{lam}[t_1](x.e_2)\equiv\text{lam}[t_1](x.e_2'):t_1\to t_2}
$$
Here in first rule for *call-by-value* dynamics, $x:t,x\text{ val}$ paired hypotheses are required in all definitional equality judgements $\Gamma\vdash e_1\equiv e_2:t$

#### Dynamic Scoping

**Substitution**
: Static binding substitution which is type safe.
```
    e1 := lam(x:str) y+|x|
    e2 := lam(y:str) f(y)
    
    [e1/f]e2 = lam(y2:str)(lam(x:str) y1+|x|)(y2)
             = lam(y2:str) y1+|y2| # y1 num and y2 str
```

**Replacement**
: Dynamic binding replacement which is not type safe.
```
    e1 := lam(x:str) y+|x|
    e2 := lam(y:str) f(y)
    
    [e1/f]e2 = lam(y:str)(lam(x:str) y+|x|)(y)
             = lam(y:str) y+|y| # type error
```

### Godel's T

#### $L\{\text{nat}\to\}$

**Syntax** for $L\{\text{nat}\to\}$
: Given by,
```
    Sort Typ Exp
    Typ t ::= nat               # natural numbers
              arr(t1,t2)        # t1->t2 functions
    Exp e ::= x                 # variable
              z                 # zero
              s(e)              # successor
              rec(e,e0,x.y.e1)  # primitive recursion e{z=>e0 | s(x) with y=>e1}
              lam[t](x.e)       # lambda abstraction
              ap(e1,e2)         # application
```
Here we write $\bar{n}$ to represent $s(\dots s(z))$ when successor is applied $n\ge0$ times to zero.

**Statics** for $L\{\text{nat}\to\}$
: Given by following typing rules,
$$
    \frac{}{\Gamma,x:t\vdash x:t}\ \ \ 
    \frac{}{\Gamma\vdash z:\text{nat}}\ \ \ 
    \frac{\Gamma\vdash e:\text{nat}}{\Gamma\vdash \text{s}(e):\text{nat}}
$$
$$
    \frac{\Gamma\vdash e:\text{nat}\ \ \ \Gamma\vdash e_0:t\ \ \ \Gamma,z:\text{nat},y:t\vdash e_1:t}{\Gamma\vdash\text{rec}(e,e_0,x.y.e_1):t}
$$
$$
    \frac{\Gamma,x:t2\vdash e:t1}{\Gamma\vdash\text{lam}[t2](x.e):\text{arr}(t2,t1)}\ \ \ 
    \frac{\Gamma\vdash e_1:\text{arr}(t_2,t)\ \ \ \Gamma\vdash e_2:t_2}{\Gamma\vdash\text{ap}(e_1,e_2):t}
$$

> **Lemma** : $\Gamma\vdash e:t$ and $\Gamma,x:t\vdash e': t'\implies\Gamma\vdash[e/x]e':t'$

**Closed Values** for $L\{\text{nat}\to\}$
: Defined using following rules,
$$
    \frac{}{z\text{ val}}\ \ \ 
    \frac{[e\text{ val}]}{\text{s}(e)\text{ val}}\ \ \ 
    \frac{}{\text{lam}[t](x.e)\text{ val}}
$$
Premise in second rule ensures an *eager* interpretation. If excluded it gives the *lazy* interpretation.

**Dynamics** for $L\{\text{nat}\to\}$
: Transition rules are as follows,
$$
    \left[\frac{e\mapsto e'}{\text{s}(e)\mapsto \text{s}(e')}\right]\ \ \ 
    \frac{e_1\mapsto e_1'}{\text{ap}(e_1,e_2)\mapsto \text{ap}(e_1',e_2)}\ \ \ 
    \left[\frac{e_1\text{ val}\ \ \ e_2\mapsto e_2'}{\text{ap}(e_1,e_2)\mapsto \text{ap}(e_1,e_2')}\right]\ \ \ 
$$
$$
    \frac{[e_2\text{ val}]}{\text{ap}(\text{lam}[t](x.e),e_2)\mapsto [e_2/x]e}\ \ \ 
    \frac{e\mapsto e'}{\text{rec}(e,e_0,x.y.e_1)\mapsto\text{rec}(e',e_0,x.y.e_1)}\ \ \ 
    \frac{}{\text{rec}(z,e_0,x.y.e_1)\mapsto e_0}
$$
$$
    \frac{\text{s}(e)\text{ val}}{\text{rec}(\text{s}(e),e_0,x.y.e_1)\mapsto[e,\text{rec}(e,e_0,x.y.e_1)/x,y]e_1}
$$

> **Cannonical forms Lemma** : If $e:t$ and $e\text{ val}$ then,
> - $t:\text{nat}\implies\exist n, e=\bar{n}$
> - $t:t_1\to t_2\implies\exist e_2, e=\lambda(x:t_1)e_2$

> **Theorem** : Godel's T follows type safety.

#### Definability

**Definitional Equality** for $L\{\text{nat}\to\}$ ($\equiv$)
: Defined by these axioms,
$$
    \frac{}{\Gamma\vdash\text{ap}(\text{lam}[t](x.e_2),e_1)\equiv[e_1/x]e_2:t}\ \ \ 
    \frac{}{\Gamma\vdash\text{rec}(z,e_0,x.y.e_1)\equiv e_0:t}
$$
$$
    \frac{}{\Gamma\vdash\text{rec}(\text{s}(e),e_0,x.y.e_1)\equiv[e,\text{rec}(e,e_0,x.y.e_1)/x,y]e_1:t}
$$

**Definable** ($f\leftrightarrow e_f$)
: $f:\N\to\N$ is *definable* $\iff\exists e_f:\text{nat}\to\text{nat}$,
$$
    \forall n\in\N,\ \ \ e_f(\bar{n})\equiv\bar{f(n)}:\text{nat}
$$
For example, if $d(n)=2*n$ then,
$$
    e_d := \lambda(x:\text{nat})\text{ rec }x\{z\Rightarrow z|\text{s}(u)\text{ with }v\Rightarrow\text{s}(\text{s}(v))\}
$$
Thus $d$ is a *first-order primitive recurisve function* definable in $L\{\text{nat}\to\}$

> **Ackermann function** is a higher-order primitive recursive function.

#### Undefinability

> **Theorem** : $e:t\implies\exists v\text{ val},e\equiv v:t$. This means it is impossible to define infite loops in $L\{\text{nat}\to\}$.

> **Diagonalization Theorem** : There exist natural functions that can't be defined in Godel's T. It is **terminating** but not **universal**. Many other programming languages are **universal** but not **terminating** but never both.

### Plotkin's PCF

#### Partial Functions

Let $f:\N\to\N$ be a recursive partial function, something like factorial.
$$
    f(n) = n\{0\Rightarrow 1 | n'+1\Rightarrow n*f(n')\}
$$
Then we can define a function $F$ such that,
$$
    F(f) = n\to n\{0\Rightarrow 1 | n'+1\Rightarrow n*f(n')\}
$$

**Fixed Point** ($\text{fix}(F) = f$)
: Basically $f$ such that $F(f)=f$.

> **Theorem** : $\text{fix}(F)$ always exists.
> 
> Let $\phi$ be a partial function approximating $f$ on some of it's domain and undefined otherwise. So $\phi(m)=n\implies f(m)=n$ but not conversely. Similarly $\bot:\N\to\N$ is the worst such approximation such that it is undefined everywhere. $\phi'=F(\phi)$ is an improvement on $\phi$ as it extends it's definition over the domain of $f$. This way we can define,
> $$
>    \text{fix}(F) = \lim_{i\to\infty}F^{(i)}(\bot)
> $$
> $f$ obtained this way is not necessarily **total**. It can remain undefined on parts of it's domain and hence be non-terminating when called with those inputs.

#### $L\{\text{nat}\rightharpoonup\}$

**Syntax** for $L\{\text{nat}\rightharpoonup\}$
: Extending Godel's T,
```
    Sort Typ Exp
    Typ t ::= nat               # natural numbers
              parr(t1,t2)       # partial function
    Exp e ::= x                 # variable
              z                 # zero
              s(e)              # successor
              ifz(e,e0,x.e1)    # zero test ifz e{z=>e0 | s(x)=>e1}
              lam[t](x.e)       # abstraction
              ap(e1,e2)         # application
              fix[t](x.e)       # general recursion
```

**Statics** for $L\{\text{nat}\rightharpoonup\}$
: New rules for `ifz` and `fix` are,
$$
    \frac{\Gamma\vdash e:\text{nat}\ \ \ \Gamma\vdash e_0:t\ \ \ \Gamma,x:\text{nat}\vdash e_1:t}{\Gamma\vdash\text{ifz}(e,e_0,x.e_1):t}\ \ \ 
    \frac{\Gamma,x:t\vdash e:t}{\Gamma\vdash fix[t](x.e):t}
$$

**Closed Values** for $L\{\text{nat}\rightharpoonup\}$
: Same as Godel's T

**Dynamics** for $L\{\text{nat}\rightharpoonup\}$
: Extending Godel's T with,
$$
    \frac{e\mapsto e'}{\text{ifz}(e,e_0,x.e_1)\mapsto\text{ifz}(e',e_0,x.e_1)}\ \ \ 
    \frac{}{\text{ifz}(z,e_0,x.e_1)\mapsto e_0}
$$
$$
    \frac{\text{s}(e)\text{ val}}{\text{ifz}(\text{s}(e),e_0,x.e_1)\mapsto[e/x]e_1}\ \ \ 
    \frac{}{\text{fix}[t](x.e)\mapsto[\text{fix}[t](x.e)/x]e}
$$

> **Theorem** : Plotkin's PCF is type safe.

**Definitional Equality** for $L\{\text{nat}\rightharpoonup\}$
: Defined with these axioms,
$$
    \frac{}{\Gamma\vdash\text{ifz}(z,e_0,x.e_1)\equiv e_0:t}\ \ \ 
    \frac{}{\Gamma\vdash\text{ifz}(\text{s}(e),e_0,x.e_1)\equiv[e/x]e_1:t}
$$
$$
    \frac{}{\Gamma\vdash\text{fix}[t](x.e)\equiv[\text{fix}[t](x.e)/x]e:t}\ \ \ 
    \frac{}{\Gamma\vdash\text{ap}(\text{lam}[t_1](x.e_2),e_1)\equiv[e_1/x]e_2:t_2}
$$

> A partial function $\phi:\N\to\N$, is **definable** in $L\{\text{nat}\rightharpoonup\}$ iff it is **partial recursive**.

## Finite Data Types

### Product Types

#### Nullary and Binary Products

**Syntax** of Product Types
: Given by following grammar,
```
    Typ t ::= unit          # nullary product
              prod(t1,t2)   # t1xt2 binary product
    Exp e ::= triv          # <> null tuple
              pair          # <e1,e2> ordered pair
              pr[l](e)      # e.l left projection
              pr[r](e)      # e.r right projection
```

**Statics** of Product Types
: Given by following rules,
$$
    \frac{}{\Gamma\vdash\langle\rangle:unit}\ \ \ 
    \frac{\Gamma\vdash e_1:t_1\ \ \ \Gamma\vdash e_2:t_2}{\Gamma\vdash\langle e_1,e_2\rangle:t_1\times t_2}\ \ \ 
    \frac{\Gamma\vdash e:t_1\times t_2}{\Gamma\vdash e\cdot l:t_1}\ \ \ 
    \frac{\Gamma\vdash e:t_1\times t_2}{\Gamma\vdash e\cdot r:t_2}
$$

**Dynamics** of Product Types
: Given by following rules,
$$
    \frac{}{\langle\rangle\text{ val}}\ \ \ 
    \frac{[e_1\text{ val}\ \ \ e_2\text{ val}]}{\langle e_1,e_2\rangle\text{ val}}\ \ \ 
    \left[\frac{e_1\mapsto e_1'}{\langle e_1,e_2\rangle\mapsto\langle e_1',e_2\rangle}\right]\ \ \ 
    \left[\frac{e_1\text{ val}\ \ \ e_2\mapsto e_2'}{\langle e_1,e_2\rangle\mapsto\langle e_1,e_2'\rangle}\right]
$$
$$
    \frac{e\mapsto e'}{e\cdot l\mapsto e'\cdot l}\ \ \ 
    \frac{e\mapsto e'}{e\cdot r\mapsto e'\cdot r}\ \ \ 
    \frac{[e_1\text{ val}]\ \ \ [e_2\text{ val}]}{\langle e_1,e_2\rangle\cdot l\mapsto e_1}\ \ \ 
    \frac{[e_1\text{ val}]\ \ \ [e_2\text{ val}]}{\langle e_1,e_2\rangle\cdot r\mapsto e_2}
$$
Brackets can be omitted for *lazy* dynamics instead of *eager* dynamics of pairing.

> **Theorem** : Product Types follow type safety.

#### Finite Products

**Syntax** of Finite Products
: Given by following grammar,
```
    Typ t ::= prod({i->ti} for i in I)  # product
    Exp e ::= tpl({i->ei} for i in I)   # tuple
              pr[i](e)                  # e.i projection
```
Here $I$ stands for a finite *index set* over which the products are formed. The type $\text{prod}(\{i\hookrightarrow t_i\}_{i\in I})$ or $\prod_{i\in I}t_i$ for short, is the type of *$I$-tuples* where $e_i:t_i,\forall i\in I$. An *$I$-tuple* has the form, $\text{tpl}(\{i\hookrightarrow e_i\}_{i\in I})$ or $\langle e_i\rangle_{i\in I}$ and $\forall i\in I$, the *$i$-th projection* from an $I$-tuple $e$ is written as $\text{pr}$ or $e\cdot i$.

**Statics** of Finite Products
: Given by following rules,
$$
    \frac{\Gamma\vdash e_1:t_1\ \ \ \dots\ \ \ \Gamma\vdash e_n:t_n}{\Gamma\vdash\langle e_i\rangle_{i\in\{1,\dots,n\}}:\prod_{i\in\{1,\dots,n\}}t_i}\ \ \ 
    \frac{\Gamma\vdash e:\prod_{i\in\{1,\dots,n\}}t_i\ \ \ (1\le k\le n)}{\Gamma\vdash e\cdot i_k:t_k}
$$

**Dynamics** of Finite Products
: Given by following rules,
$$
    \frac{[e_1\text{ val}\ \ \ \dots\ \ \ e_n\text{ val}]}{\langle e_i\rangle_{i\in\{1,\dots,n\}}\text{ val}}\ \ \
    \frac{e\mapsto e'}{e\cdot i\mapsto e'.i}\ \ \ 
    \frac{\langle e_i\rangle_{i\in\{1,\dots,n\}}\text{ val}}{\langle e_i\rangle_{i\in\{1,\dots,n\}}\cdot i_k\mapsto e_k}
$$
$$
    \left[\frac{e_1\text{ val}\ \ \ \dots e_{j-1}\text{ val}\ \ \ e_j\mapsto e_j'\ \ \ e_{j+1}'=e_{j+1}\ \ \ \dots\ \ \ e_n'=e_n}{\langle e_i\rangle_{i\in\{1,\dots,n\}}\mapsto\langle e_i'\rangle_{i\in\{1,\dots,n\}}}\right]
$$

> **Theorem** : Finite product types are type safe.

#### Recursion as Products

**Primitive Recursion** as Product type
: $\text{iter}(e,e_0,x.e_1)$ can be defined with tuples as,
$$
    \text{iter}(e,\langle z,e_0\rangle,x.\langle\text{s}(x\cdot l), [x\cdot r/x]e_1\rangle)
$$

**Mutual Recursion** as Product type
: Mutually defined isEven and isOdd functions can be represented as $\langle\text{even}\hookrightarrow\text{nat}\to\text{nat},\text{odd}\hookrightarrow\text{nat}\to\text{nat}\rangle$ while referencing each other.

### Sum Types

#### Nullary and Binary Sums

**Syntax** of Sum Types
: Given by following grammar,
```
    Typ t ::= void                  # nullary sum
              sum(t1,t2)            # t1+t2 binary sum
    Exp e ::= abort[t](e)           # abort
              in[t1,t2][l](e)       # l.e left injection
              in[t1,t2][r](e)       # r.e right injection
              case(e,x1.e1,x2.e2)   # case e{l.x1=>e1 | r.x2=>e2} case analysis
```

**Statics** of Sum Types
: Given by following rules,
$$
    \frac{\Gamma\vdash e:\text{void}}{\Gamma\vdash\text{abort}(e):t}\ \ \ 
    \frac{\Gamma\vdash e:t_1}{\Gamma\vdash \text{l}\cdot e:t_1+t_2}\ \ \ 
    \frac{\Gamma\vdash e:t_2}{\Gamma\vdash \text{r}\cdot e:t_1+t_2}
$$
$$
    \frac{\Gamma\vdash e:t_1+t_2\ \ \ \Gamma,x_1:t_1\vdash e_1:t\ \ \ \Gamma,x_2:t_2\vdash e_2:t}{\Gamma\vdash\text{case}(e,x_1.e_1,x_2.e_2):t}
    
$$

**Dynamics** of Sum Types
: Given by following transition rules,
$$
    \frac{e\mapsto e'}{\text{abort}(e)\mapsto\text{abort}(e')}\ \ \ 
    \frac{[e\text{ val}]}{\text{l}\cdot e\text{ val}}\ \ \ 
    \frac{[e\text{ val}]}{\text{r}\cdot e\text{ val}}\ \ \ 
    \left[\frac{e\mapsto e'}{\text{l}\cdot e\mapsto\text{l}\cdot e'}\right]
$$
$$
    \left[\frac{e\mapsto e'}{\text{r}\cdot e\mapsto\text{r}\cdot e'}\right]\ \ \ 
    \frac{e\mapsto e'}{\text{case}(e,x_1.e_1,x_2.e_2)\mapsto\text{case}(e',x_1.e_1,x_2.e_2)}
$$
$$
    \frac{[e\text{ val}]}{\text{case}(\text{l}\cdot e,x_1.e_1,x_2.e_2)\mapsto[e/x_1]e_1}\ \ \ 
    \frac{[e\text{ val}]}{\text{case}(\text{r}\cdot e,x_1.e_1,x_2.e_2)\mapsto[e/x_2]e_2}
$$

> **Theorem** : Sum Types are type safe.

#### Finite Sums

**Syntax** of Finite Sums
: Given by following grammar,
```
    Typ t ::= sum({i->ti} for i in I)       # sum
    Exp e ::= case(e,{i->xi.ei} for i in I) # case analysis
              in[ti for i in I][i](e)       # i.e injection
```
Here $I$ stands for a finite *index set* over which the sums are formed. The type $\text{sum}(\{i\hookrightarrow t_i\}_{i\in I})$ or $\sum_{i\in I}t_i$ for short, is the type of *$I$-classified* values of the form $\text{in}[I][i][e_i]$ or $i\cdot e_i$ for short, where $i\in I$ and $e_i:t_i$. An $I$-classified value is analyzed by an $I$-way case analysis of the form $\text{case}(e,\{i\hookrightarrow t_i\}_{i\in I})$.

**Statics** of Finite Sums
: Defined by following rules,
$$
    \frac{\Gamma\vdash e:t_k\ \ \ (1\le k\le n)}{\Gamma\vdash i_k\cdot e:\sum_{i\in I}t_i}
$$
$$
    \frac{\Gamma\vdash e:\sum_{i\in T}t_i\ \ \ \Gamma,x_1:t_1\vdash e_1:t\ \ \ \dots\ \ \ \Gamma,x_n:t_n\vdash e_n:t}{\Gamma\vdash\text{case}(e,\{i\hookrightarrow t_i\}_{i\in I}):t}
$$

**Dynamics** of Finite Sums
: Given by following rules,
$$
    \frac{[e\text{ val}]}{i\cdot e\text{ val}}\ \ \ 
    \frac{e\mapsto e'}{\text{case}(e,\{i\hookrightarrow t_i\}_{i\in I})\mapsto\text{case}(e',\{i\hookrightarrow t_i\}_{i\in I})}
$$
$$
    \left[\frac{e\mapsto e'}{i\cdot e\mapsto i\cdot e'}\right]\ \ \ 
    \frac{i\cdot e\text{ val}}{\text{case}(i\cdot e,\{i\hookrightarrow t_i\}_{i\in I})\mapsto[e/x_i]e_i}
$$

> **Theorem** : Finite sums are type safe.

#### Applications of Sum Types

**Void vs Unit**
: *Unit* has only one element $\langle\rangle$ whereas *void* has no elements at all. If $e:\text{unit}$ and if $e\text{ val}$ then it has to be $\langle\rangle$ i.e. $e$ has no interesting value. On the other hand, if $e:\text{void}$ then $e$ must not yield a value as if it did, it would be a value of type $\text{void}$ which there are none.

**Booleans**
: Can be defined with binary sums and nullary products as,
```
    bool                    = unit+unit
    true                    = l.<>
    false                   = r.<>
    if e then e1 else e2    = case e{l.x1=>e1 | r.x2=>e2}
```

**Enumerations**
: Can be defined with finite sums and nullary products. For example when $I = \{\spadesuit,\heartsuit,\clubsuit,\diamondsuit\}$ we can define $\text{suit} = [unit]_{i\in I}$. Type $\text{suit}$ has, as elimination form, the case analysis,
$$
    \text{case }e\{\spadesuit\Rightarrow e_0\ |\ \heartsuit\Rightarrow e_1\ |\ \clubsuit\Rightarrow e_2\ |\ \diamondsuit\Rightarrow e_3\}
$$

## Dynamic and Variable Types

### Untyped $\lambda$-Calculus

#### $L\{\lambda\}$

**Syntax** of $L\{\lambda\}$
: Given by following grammar,
```
    Exp u ::= x         # variable
              lam(x.u)  # lambda abstraction
              ap(u1,u2) # u1(u2) application
```

**Statics** of $L\{\lambda\}$
: Defined by hypothetical judgements of the form $x_1\text{ ok},x_2\text{ ok},\dots,x_n\text{ ok}\vdash u\text{ ok}$ stating that $u$ is a well-formed expression involving variables $x_1,\dots,x_n$. This relation is inductively defined by the following rules,
$$
    \frac{}{\Gamma,x\text{ ok}\vdash x\text{ ok}}\ \ \ 
    \frac{\Gamma\vdash u_1\text{ ok}\ \ \ \Gamma\vdash u_2\text{ ok}}{\Gamma\vdash\text{ap}(u_1,u_2)\text{ ok}}\ \ \ 
    \frac{\Gamma,x\text{ ok}\vdash u\text{ ok}}{\Gamma\vdash\lambda(x\cdot u)\text{ ok}}\ \ \ 
$$

**Definitional Equality** for $L\{\lambda\}$ ($\equiv$)
: It is a judgement of the form $\Gamma\vdash u\equiv u'$ where $\Gamma=x_1\text{ ok},\dots,x_n\text{ ok}\exists n\ge0$ and $u$ and $u'$ are terms having at most the variables $x_1,\dots,x_n$ free. It is inductively defined by the following rules,
$$
    \frac{}{\Gamma,u\text{ok}\vdash u\equiv u}\ \ \ 
    \frac{\Gamma\vdash u\equiv u'}{\Gamma\vdash u'\equiv u}\ \ \ 
    \frac{\Gamma\vdash u\equiv u'\ \ \ \Gamma\vdash u'\equiv u''}{\Gamma\vdash u\equiv u''}
$$
$$
    \frac{\Gamma\vdash e_1\equiv e_1'\ \ \ \Gamma\vdash e_2\equiv e_2'}{\Gamma\vdash \text{ap}(e_1,e_2)\equiv\text{ap}(e_1',e_2')}\ \ \ 
    \frac{\Gamma,x\text{ ok}\vdash u\equiv u'}{\Gamma\vdash\lambda(x.u)\equiv\lambda(x.u')}
$$
$$
    \frac{\Gamma,x\text{ ok}\vdash e_2\text{ ok}\ \ \ \Gamma\vdash e_1\text{ ok}}{\Gamma\vdash\text{ap}(\lambda(x.e_2),e_1)\equiv[e_1/x]e_2}
$$

#### Definability

> **Chruch's Law** : It states that any conceivable notion of computable function on natural numbers is equivalent to the $\lambda$-calculus. Thus $L\{\lambda\}$ is **Turing-complete** and as expressive as **Plotkin's PCF**.

**Church Numerals**
: Natural number can be represented in terms of $\lambda$-terms as,
$$
    \bar0 := \lambda\ (b)\ \lambda\ (s)\ b
$$
$$
    \text{succ}(\bar{n}) = \bar{n+1} := \lambda\ (b)\ \lambda\ (s)\ s(\bar{n}(b)(s))
$$

**Ordered Pairs**
: Can be represented as,
$$
    \langle u_1,u_2\rangle := \lambda\ (f)\ f(u_1)(u_2)
$$
$$
    u\cdot l := u(\lambda\ (x)\ \lambda\ (y)\ x)
$$
$$
    u\cdot r := u(\lambda\ (x)\ \lambda\ (y)\ y)
$$

**Predecessor Function**
: Can be defined as,
$$
    u_p' := \lambda\ (x)\ x(\langle\bar0,\bar0\rangle)\ (\lambda\ (y)\ \langle y\cdot r,\text{succ}(y\cdot r)\rangle)
$$
$$
    u_p := \lambda\ (x)\ u_p'(x)\cdot l
$$

**$Y$-combinator**
: It is an example of a *fixed point combinator* such that $Y(F)\equiv F(Y(F))$. It is defined as,
$$
    Y := \lambda\ (F)\ (\lambda\ (f)\ F(f(f)))\ (\lambda\ (f)\ F(f(f)))
$$

> **Scott's Theorem** : Definitional equality for the untyped $\lambda$-calculus is **undecidable**: there is no algorithm to determine whether or not two untyped $\lambda$ terms are definitionally equal.

> $\lambda$ calculus is not **untyped**, rather it is **uni-typed** with all expression have a single recursive type $D\cong D\to D$.

### Girard's System F

#### $L\{\to\forall\}$

**Syntax** of System F
: Also called *polymorphic $\lambda$-calculus*, is given by the following grammar,
```
    Typ t ::= t             # type variable
              arr(T1,T2)    # T1 -> T2 function
              all(t.T)      # [for all t in T] polymorphic 
    Exp e ::= x             # exp variable
              lam[T](x.e)   # lambda abstraction
              ap(e1,e2)     # application
              Lam(t.e)      # type abstraction
              App[T](e)     # type application
```

**Statics** of System F
: It has 2 types of judegment forms, the *type formation* $\Delta\vdash t$ (formally $\Delta\vdash t\text{ type}$) denoting that $t$ is a type and the *typing judgement* $\Delta\Gamma\vdash e:t$ denoting that $e$ is an expression of type $t$. Rules defining type formation judegment are as follows,
$$
    \frac{}{\Delta,t\vdash t}\ \ \ 
    \frac{\Delta\vdash t_1\ \ \ \Delta\vdash t_2\vdash t_2}{\Delta\vdash t_1\to t_2}\ \ \ 
    \frac{\Delta,t\vdash\tau}{\Delta\vdash\forall(t.\tau)}
$$
Rules defining the typing judgement are as follows,
$$
    \frac{}{\Delta\Gamma,x:t\vdash x:t}\ \ \ 
    \frac{\Delta,t\ \Gamma\vdash e:\tau}{\Delta\Gamma\vdash\Lambda(t.e):\forall(t.\tau)}\ \ \ 
    \frac{\Delta\Gamma\vdash e:\forall(t.\tau')\ \ \ \Delta\vdash\tau}{\Delta\Gamma\vdash e[\tau]:[\tau/t]\tau'}
$$
$$
    \frac{\Delta\vdash t_1\ \ \ \Delta\Gamma,x:t_1\vdash e:t_2}{\Delta\Gamma\vdash\lambda(x.e):t_1\to t_2}\ \ \ 
    \frac{\Delta\Gamma\vdash e_1:t_2\to t_1\ \ \ \Delta\Gamma\vdash e_2:t_2}{\Delta\Gamma\vdash e_1(e_2):t_1}
$$

> **Regularity Lemma** : If $\Delta\Gamma\vdash e:t$ and $\Delta\vdash t_i$ for each assumption $x_i:t_i\in\Gamma$ then $\Delta\vdash t$.

> **Substitution Lemma** : Following holds,
> 1. $\Delta,t\vdash\tau'$ and $\Delta\vdash\tau\implies\Delta\vdash[\tau/t]\tau'$
> 2. $\Delta,t\ \Gamma\vdash e':\tau'$ and $\Delta\vdash\tau\implies\Delta[\tau/t]\Gamma\vdash[\tau/t]e':[\tau/t]\tau'$
> 3. $\Delta\Gamma,x:t\vdash e':t'$ and $\Delta\Gamma\vdash e:t\implies\Delta\Gamma\vdash[e/x]e':t'$

> **Polymorphic Identity function** ($I$) : Written as,
> $$
>   \Lambda\ (t.\lambda\ (x:t)\ x):\forall(t.t\to t)
> $$

> **Polymorphic Composition function** ($C$) : Written as,
> $$
>   \Lambda\ (t_1.\Lambda\ (t_2.\Lambda\ (t_3.\lambda\ (f:t_2\to t_3)\ \lambda\ (g:t_1\to t_2)\lambda\ (x:t_1)\ f(g(x)))))
> $$
> with type,
> $$
>   \forall(t_1.\forall(t_2.\forall(t_3.(t_2\to t_3)\to(t_1\to t_2)\to(t_1\to t_3))))
> $$

**Dynamics** of System F
: Given by following rules,
$$
    \frac{}{\lambda(x.e)\text{ val}}\ \ \ 
    \frac{}{\Lambda(t.e)\text{ val}}\ \ \ 
    \frac{[e_2\text{ val}]}{(\lambda(x.e))(e_2)\mapsto[e_2/x]e}\ \ \ 
    \frac{e_1\mapsto e_1'}{e_1(e_2)\mapsto e_1'(e_2)}
$$
$$
    \left[\frac{e_1\text{ val}\ \ \ e_2\mapsto e_2'}{e_1(e_2)\mapsto e_1(e_2')}\right]\ \ \ 
    \frac{}{(\Lambda(t.e))[\tau]\mapsto[\tau/t]e}\ \ \ 
    \frac{e\mapsto e'}{e[\tau]\mapsto e'[\tau]}
$$

> **Cannonical Forms Lemma** : Suppose $e:\tau$ and $e\text{ val}$ then,
> 1. $\tau=t_1\to t_2\implies e=\lambda(x.e_2)$ with $x:t_1\vdash e_2:t_2$
> 2. $\tau=\forall(t.\tau')\implies e=\Lambda(t.e')$ with $t\vdash e':\tau'$

> **Theorem** : System F is type safe.

#### Polymorphic Definability

**Definitional Equality** for System F $(\equiv)$
: Given by rules like the following,
$$
    \frac{\Delta\Gamma,x:t_1\vdash e_2:t_2\ \ \ \Delta\Gamma\vdash e_1:t_1}{\Delta\Gamma\vdash\lambda(x:t)e_2(e_1)\equiv[e_1/x]e_2:t_2}\ \ \ 
    \frac{\Delta,t\ \Gamma\vdash e:\tau\ \ \ \Delta\vdash\rho}{\Delta\Gamma\vdash\Lambda(t.e)[\rho]\equiv[\rho/t]e:[\rho/t]\tau}
$$

**Nullary Product** (`unit`)
: Definable in $L\{\to\forall\}$ as the identity function,
$$
    \text{unit}:=\forall(r.r\to r)\ \ \ 
    \langle\rangle:=\Lambda\ (r.\lambda\ (x:r)\ x)
$$

**Binary Product** ($t_1\times t_2$)
: Definable as ordered pair in untyped $\lambda$-calculus
$$
    t_1\times t_2:= \forall(r.(t_1\to t_2\to r)\to r)\ \ \ 
    \langle e_1,e_2\rangle :=\Lambda(r.\lambda\ (x:t_1\to t_2\to r)\ x(e_1)(e_2))
$$
$$
    e\cdot l:=e[t_1](\lambda\ (x:t_1)\ \lambda\ (y:t_2)\ x)\ \ \ 
    e\cdot r:=e[t_1](\lambda\ (x:t_1)\ \lambda\ (y:t_2)\ y)
$$

**Nullary Sum** (`void`)
: Definable in $L\{\to\forall\}$ as,
$$
    \text{void}:=\forall(r.r)\ \ \ 
    \text{abort}[t]e:=e[t]
$$

**Binary Sum** ($t_1+t_2$)
: Definable in $L\{\to\forall\}$ as,
$$
    t_1+t_2:=\forall(r.(t_1\to t)\to(t_2\to r)\to r)
$$
$$
    \text{case}\ e\{l\cdot x_1\Rightarrow e_1|r\cdot x_2\Rightarrow e_2\}:=e[t](\lambda\ (x_1:t_1)\ e_1)\ (\lambda\ (x_2:t_2)\ e_2)
$$
$$
    l\cdot e:=\Lambda(r.\lambda\ (x:t_1\to r)\ \lambda\ (y:t_2\to r)\ x(e))\ \ \ 
    r\cdot e:=\Lambda(r.\lambda\ (x:t_1\to r)\ \lambda\ (y:t_2\to r)\ y(e))
$$

**Natural Numbers** (`nat`, `z`, `s`, `iter`)
: Definable in $L\{\to\forall\}$ as,
$$
    \text{nat}:=\forall(t.t\to(t\to t)\to t)\ \ \ 
    \text{z}:=\Lambda(t.\lambda\ (z:t)\ \lambda\ (s:t\to t)\ z)
$$
$$
    \text{s}(e):=\Lambda(t.\lambda\ (z:t)\ \lambda\ (s:t\to t)\ s(e[t](z)(s)))\ \ \
    \text{iter}(e_0,e_1,x.e_2):=e_0[t](e_1)(\lambda\ (x:t)\ e_2)
$$

#### Restricted Forms of Polymorphism

**Impredicativity**
: Consider $\tau=\forall(t.t\to t)$ and $e:t$ such that $e[\tau](e) = e$. Ability to define such expressions is a property of $L\{\to\forall\}$ called *impredicativity*. In contrast with $L\{\to\}$ where the type of application of a function is evidently smaller than the type of the function itself.

**Predicative Fragment**
: The restriction to quantification only over unquantified types is called *predicative polymorphism* or *predicative fragment* which is much less expressive than the full impredicative language.

**Prenex Fragment** ($L^1\{\to\forall\}$)
: A more restrictive form of polymorphism called *prenex fragment* which restricts polymorphism to occur only at the outermost level.

**Rank-Restricted Fragment** ($L^k\{\to\forall\}$)
: The binary distinction between monomorphic and polymorphic types in prenex fragment may be generalized to form a hierarchy of languages in which the occurrences of polymorphic types are restricted in relation to function types. Here types of rank $k$ are defined