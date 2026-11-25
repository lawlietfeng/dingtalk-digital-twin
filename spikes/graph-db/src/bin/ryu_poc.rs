#[cfg(feature = "ryu")]
fn main() -> anyhow::Result<()> {
    use ryugraph::{Connection, Database, SystemConfig};
    let db_path = std::env::temp_dir().join(format!("twin-ryu-poc-{}.db", std::process::id()));
    let db = Database::new(&db_path, SystemConfig::default())?;
    let conn = Connection::new(&db)?;

    conn.query("CREATE NODE TABLE Person(id STRING, name STRING, PRIMARY KEY(id));")?;
    conn.query("CREATE NODE TABLE Product(id STRING, name STRING, PRIMARY KEY(id));")?;
    conn.query("CREATE NODE TABLE Project(id STRING, name STRING, PRIMARY KEY(id));")?;
    conn.query(
        "CREATE REL TABLE WORKS_ON(FROM Person TO Product, valid_from STRING, confidence DOUBLE);",
    )?;
    conn.query(
        "CREATE REL TABLE OWNS(FROM Person TO Product, valid_from STRING, confidence DOUBLE);",
    )?;
    conn.query("CREATE REL TABLE WORKS_ON_PROJECT(FROM Person TO Project, valid_from STRING, confidence DOUBLE);")?;
    conn.query("CREATE REL TABLE PARTNER_OF(FROM Person TO Project, valid_from STRING, confidence DOUBLE);")?;

    conn.query("CREATE (:Person {id: 'lawliet', name: 'Lawliet'});")?;
    conn.query("CREATE (:Person {id: 'li', name: '李四'});")?;
    conn.query("CREATE (:Product {id: 'product-a', name: '产品 A'});")?;
    conn.query("CREATE (:Project {id: 'atlas', name: '项目 Atlas'});")?;
    conn.query("MATCH (p:Person {id: 'lawliet'}), (prod:Product {id: 'product-a'}) CREATE (p)-[:WORKS_ON {valid_from: '2026-01-01', confidence: 1.0}]->(prod);")?;
    conn.query("MATCH (p:Person {id: 'li'}), (prod:Product {id: 'product-a'}) CREATE (p)-[:OWNS {valid_from: '2026-09-01', confidence: 0.95}]->(prod);")?;
    conn.query("MATCH (p:Person {id: 'lawliet'}), (project:Project {id: 'atlas'}) CREATE (p)-[:WORKS_ON_PROJECT {valid_from: '2026-06-01', confidence: 0.9}]->(project);")?;
    conn.query("MATCH (p:Person {id: 'li'}), (project:Project {id: 'atlas'}) CREATE (p)-[:PARTNER_OF {valid_from: '2026-06-01', confidence: 0.8}]->(project);")?;

    let owner = conn.query("MATCH (p:Person)-[r:OWNS]->(prod:Product {id: 'product-a'}) RETURN p.id, p.name, r.valid_from, r.confidence;")?;
    println!("product_owner rows:");
    println!("{owner}");

    let route = conn.query("MATCH (me:Person {id: 'lawliet'})-[:WORKS_ON]->(prod:Product {id: 'product-a'})<-[:OWNS]-(owner:Person) RETURN owner.id, owner.name;")?;
    println!("issue_routing rows:");
    println!("{route}");

    println!("ryu_poc=ok");
    Ok(())
}

#[cfg(not(feature = "ryu"))]
fn main() {
    eprintln!("run with: cargo run -p graph-db-poc --features ryu --bin ryu_poc");
}
